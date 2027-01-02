import { assert, describe, layer } from "@effect/vitest"
import {
  clearingTimers,
  HouseholdId,
  IsoDate,
  MealPrepEdit,
  MealPrepInput,
  type MealSlot,
  MemberId,
  MondayDate,
  planChanges,
  type PrepClock,
  PrepEvent,
  RecipeContent,
  type RecipeId,
  Servings
} from "@refood/domain"
import { Clock, DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  CookingTimerRepository,
  CookingTimerRepositoryLive,
  HouseholdScope,
  MealPrepRepository,
  MealPrepRepositoryLive,
  PantryRepository,
  PantryRepositoryLive,
  PlanRepository,
  PlanRepositoryLive,
  purgeExpired,
  RecipeRepository,
  RecipeRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const member = (household: string, last: string) => ({
  householdId: HouseholdId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3e0${household}`),
  memberId: MemberId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3e1${last}`)
})
const cook = member("1", "1")
const partner = member("1", "2")
const neighbour = member("2", "3")

/**
 * What the time is for the stores. It is not the `TestClock`, which the connection pool sleeps on:
 * moved by years, that one would run every wake-up in between.
 */
const time = { now: 0 }
const timeIs = (iso: string) =>
  Effect.sync(() => {
    time.now = DateTime.toEpochMillis(DateTime.makeUnsafe(iso))
  })

const atThatTime = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.clockWith((clock) =>
    Effect.provideService(effect, Clock.Clock, {
      currentTimeMillisUnsafe: () => time.now,
      currentTimeMillis: Effect.sync(() => time.now),
      currentTimeNanosUnsafe: () => BigInt(time.now) * 1_000_000n,
      currentTimeNanos: Effect.sync(() => BigInt(time.now) * 1_000_000n),
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(duration)
    })
  )

const as = <A, E, R>(who: typeof cook, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    atThatTime,
    Effect.provide(
      Layer.mergeAll(
        MealPrepRepositoryLive,
        PantryRepositoryLive,
        PlanRepositoryLive,
        RecipeRepositoryLive,
        CheckpointRepositoryLive,
        CookingTimerRepositoryLive
      ).pipe(Layer.provideMerge(Layer.succeed(HouseholdScope, who))),
      // Its own repositories, where one Member acts inside what another does.
      { local: true }
    )
  )

const byChef = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "chef" })

/** Runs `effect` as one turn and returns its checkpoint with the result. */
const turn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const checkpoints = yield* CheckpointRepository
    const id = yield* checkpoints.open
    const result = yield* Effect.provideService(effect, ChangeContext, {
      checkpoint: Option.some(id),
      origin: "member"
    })
    yield* checkpoints.close(id, Option.none())
    return { id, result }
  })

const undo = (id: Effect.Success<ReturnType<typeof turn>>["id"]) =>
  Effect.flatMap(CheckpointRepository, (checkpoints) => checkpoints.undo(id))

const date = (text: string) => IsoDate.make(text)
const sunday = date("2027-01-03")
const week = Schema.decodeUnknownSync(MondayDate)("2027-01-04")

const recipe = (title: string) =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "en",
    servings: 2,
    ingredients: [
      { name: "lentils", amount: { quantity: 200, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: []
  })

const input = Schema.decodeUnknownSync(MealPrepInput)
const editOf = Schema.decodeUnknownSync(MealPrepEdit)
const { StepDone, TimerPaused, TimerReset, TimerResumed, TimerSet, TimerStarted, TimerStopped } = PrepEvent.cases

const keeps = [
  { place: "fridge", days: 3 },
  { place: "freezer", days: 90 }
]

const steps = [
  {
    title: "Simmer the soup",
    actions: [{ text: "Simmer it." }],
    minutes: 10,
    dishes: [0],
    timer: { name: "Soup", seconds: 2400 }
  },
  { title: "Bread the cutlets", actions: [{ text: "Coat them." }], minutes: 20, dishes: [1] }
]

/** A new week with soup on Tuesday and Thursday and cutlets on Monday, and nothing else anywhere. */
const freshWeek = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* timeIs("2027-01-03T09:00:00Z")
  yield* sql`UPDATE meal_preps SET deleted_at = now()`
  yield* sql`DELETE FROM meal_slots`
  yield* sql`DELETE FROM weekly_plans`
  yield* sql`DELETE FROM pantry_items`
  const recipes = yield* RecipeRepository
  const plans = yield* PlanRepository
  const soup = yield* byChef(recipes.create(recipe("Lentil soup")))
  const cutlets = yield* byChef(recipes.create(recipe("Cutlets")))
  const plan = yield* Effect.orDie(byChef(plans.create(week)))
  const slot = (day: number, recipeId: RecipeId) =>
    byChef(plans.addSlot(plan.id, { day, meal: "dinner", recipeId: Option.some(recipeId), servings: Servings.make(2) }))
  const monday = yield* slot(0, cutlets.id)
  const tuesday = yield* slot(1, soup.id)
  const thursday = yield* slot(3, soup.id)
  const content = {
    title: "Sunday cooking",
    equipment: [],
    storingMinutes: 10,
    dishes: [
      {
        name: "Lentil soup",
        foods: [
          {
            name: "Lentil soup",
            unit: "piece",
            meals: [
              { slotId: tuesday.id, quantity: 2 },
              { slotId: thursday.id, quantity: 2 }
            ],
            extra: 1,
            keeps,
            howToUse: "Reheat until it bubbles."
          }
        ]
      },
      {
        name: "Cutlets",
        foods: [{ name: "Breaded cutlets, raw", unit: "piece", meals: [{ slotId: monday.id, quantity: 4 }], keeps }],
        finishing: [{ text: "Fry.", timerSeconds: 240, uses: [{ ingredient: 0 }] }]
      }
    ],
    steps
  }
  return { plan, soup, cutlets, monday, tuesday, thursday, content }
})

const cookSunday = (content: unknown) =>
  Effect.gen(function* () {
    const preps = yield* MealPrepRepository
    return (yield* byChef(preps.create(input(content), sunday))).prep
  })

const slotNow = (slot: MealSlot) =>
  Effect.gen(function* () {
    const plans = yield* PlanRepository
    const found = Option.getOrThrow(yield* plans.forWeek(week))
    const now = Option.getOrThrow(Option.fromUndefinedOr(found.slots.find((other) => other.id === slot.id)))
    return [now.state._tag, now.reserved.map(({ amount }): number => amount.quantity)] as const
  })

const stock: Effect.Effect<readonly (readonly (string | number | null)[])[], never, PantryRepository> = Effect.gen(
  function* () {
    const pantry = yield* PantryRepository
    return (yield* pantry.list).map((item) => [
      item.name,
      item.stock._tag === "Measured" ? item.stock.amount.quantity : item.stock.level,
      item.place,
      Option.getOrNull(Option.flatMap(item.homeMade, ({ madeOn }) => madeOn))
    ])
  }
)

/** Who is told of the timers that have ended by now, and of what. */
const told = Effect.gen(function* () {
  const timers = yield* CookingTimerRepository
  return (yield* timers.takeEnded(Duration.seconds(3))).map(({ dueAt, memberId, words }) => [
    memberId,
    DateTime.formatIso(dueAt),
    words.cue,
    words.dish
  ])
})

const soupMade = ["Lentil soup", 5, "freezer", "2027-01-03"]
const cutletsMade = ["Breaded cutlets, raw", 4, "fridge", "2027-01-03"]
const dish = (at: number) => ({ dish: at })

describe.skipIf(!hasTestDatabase)("MealPreps", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        for (const id of [cook.householdId, neighbour.householdId]) {
          yield* sql`INSERT INTO households (id, name) VALUES (${id}, 'Household')`
        }
        for (const who of [cook, partner, neighbour]) {
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'en')
          `
        }
      })
    )

    it.effect("is made for planned meals, found while it is active, and gone when its turn is undone", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, cutlets, monday, soup } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const made = yield* turn(preps.create(input(content), sunday))
          const { meals, prep } = made.result
          assert.deepStrictEqual(
            prep.content.dishes.map(({ recipeId }) => recipeId),
            [Option.some(soup.id), Option.some(cutlets.id)]
          )
          assert.strictEqual(prep.covers.length, 3)
          assert.strictEqual(prep.covers.find(({ slotId }) => slotId === monday.id)?.date, "2027-01-04")
          assert.deepStrictEqual(planChanges(prep, meals), [])
          assert.deepStrictEqual(
            (yield* preps.active).map((other) => other.prep.id),
            [prep.id]
          )

          const twice = yield* Effect.flip(byChef(preps.create(input(content), sunday)))
          assert.deepStrictEqual(
            twice.problems.map(({ _tag }) => _tag),
            ["MealInOtherPrep", "MealInOtherPrep", "MealInOtherPrep"]
          )
          yield* undo(made.id)
          assert.deepStrictEqual(yield* preps.active, [])
          assert.strictEqual((yield* Effect.flip(preps.get(prep.id)))._tag, "NotFound")
          yield* cookSunday(content)
        })
      )
    )

    it.effect("changes as a new revision, keeps the steps done, and undo brings the old content back", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday((yield* freshWeek).content)
          yield* preps.progress(prep.id, prep.revisionId, StepDone.make({ step: 1 }))
          const extraStep = { title: "Clear the table", actions: [{ text: "Clear it." }], minutes: 5, dishes: [0] }
          const changed = yield* turn(
            preps.change(prep.id, prep.version, editOf({ title: "Sunday", steps: [extraStep, ...steps] }))
          )
          const after = changed.result.prep
          assert.notStrictEqual(after.revisionId, prep.revisionId)
          assert.deepStrictEqual([after.content.title, after.progress.done], ["Sunday", [2]])
          const stale = yield* Effect.flip(byChef(preps.change(prep.id, prep.version, { cookOn: date("2027-01-02") })))
          assert.strictEqual(stale._tag, "RevisionConflict")
          const oldSteps = yield* Effect.flip(preps.progress(prep.id, prep.revisionId, StepDone.make({ step: 0 })))
          assert.strictEqual(oldSteps._tag, "RevisionConflict")

          yield* undo(changed.id)
          const back = (yield* preps.get(prep.id)).prep
          assert.deepStrictEqual([back.content, back.covers, back.progress.done], [prep.content, prep.covers, [1]])

          const moved = yield* byChef(preps.change(prep.id, back.version, { cookOn: date("2027-01-02") }))
          assert.deepStrictEqual([moved.prep.cookOn, moved.prep.revisionId], ["2027-01-02", back.revisionId])
        })
      )
    )

    it.effect("finishing one dish and stopping changes only its meals and food", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, monday, thursday, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const { id, result } = yield* turn(
            preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [dish(0)], end: false })
          )
          assert.deepStrictEqual(result.leftOut, [])
          assert.deepStrictEqual(yield* stock, [soupMade])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Cooked", [2]])
          assert.deepStrictEqual(yield* slotNow(thursday), ["Cooked", [2]])
          assert.deepStrictEqual(yield* slotNow(monday), ["Uncooked", []])
          assert.isTrue(Option.isNone(result.prep.archivedAt))

          const ended = yield* byChef(preps.end(prep.id))
          assert.isTrue(Option.isSome(ended.prep.archivedAt))
          assert.deepStrictEqual(yield* stock, [soupMade])
          assert.deepStrictEqual(yield* slotNow(monday), ["Uncooked", []])
          assert.deepStrictEqual(yield* preps.active, [])
          // Undo is all or nothing, and the MealPrep was ended since.
          assert.strictEqual((yield* Effect.flip(undo(id)))._tag, "UndoConflict")
        })
      )
    )

    it.effect("undoing a finished dish takes back its meals, its food and the finish", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, monday, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const all = { revisionId: prep.revisionId, dishes: [dish(0), dish(1)], end: false }
          const done = yield* turn(preps.finish(prep.id, all))
          assert.isTrue(Option.isSome(done.result.prep.archivedAt))
          assert.deepStrictEqual(yield* stock, [cutletsMade, soupMade])
          assert.deepStrictEqual(yield* slotNow(monday), ["Prepped", [4]])
          yield* undo(done.id)
          const back = (yield* preps.get(prep.id)).prep
          assert.deepStrictEqual([back.finished, Option.isNone(back.archivedAt)], [[], true])
          assert.deepStrictEqual(yield* stock, [])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Uncooked", []])
          assert.deepStrictEqual(yield* slotNow(monday), ["Uncooked", []])
        })
      )
    )

    it.effect("finishing a dish twice, or on two devices at once, counts it once", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const again = byChef(
            preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [dish(0), dish(0)], end: false })
          )
          yield* Effect.all([again, again, again], { concurrency: "unbounded" })
          const { version } = (yield* again).prep
          assert.strictEqual(version, 1)
          assert.deepStrictEqual(yield* stock, [soupMade])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Cooked", [2]])
        })
      )
    )

    it.effect("finishes several dishes together or not at all", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const wrong = { ...dish(1), places: [{ food: 0, place: "pantry" as const }] }
          const refused = yield* Effect.flip(
            byChef(preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [dish(0), wrong], end: true }))
          )
          assert.strictEqual(refused._tag, "MealPrepPartNotFound")
          assert.deepStrictEqual(yield* stock, [])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Uncooked", []])
          assert.strictEqual((yield* preps.get(prep.id)).prep.version, prep.version)
        })
      )
    )

    it.effect("progress made on two devices adds up, and another Member goes on from it", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday((yield* freshWeek).content)
          yield* Effect.all(
            [
              preps.progress(prep.id, prep.revisionId, StepDone.make({ step: 0 })),
              as(
                partner,
                Effect.flatMap(MealPrepRepository, (theirs) =>
                  theirs.progress(prep.id, prep.revisionId, StepDone.make({ step: 1 }))
                )
              ),
              preps.progress(prep.id, prep.revisionId, TimerStarted.make({ step: 0 }))
            ],
            { concurrency: "unbounded" }
          )
          yield* timeIs("2027-01-03T09:10:00Z")
          const seen = yield* as(
            partner,
            Effect.flatMap(MealPrepRepository, (theirs) =>
              Effect.andThen(
                theirs.progress(prep.id, prep.revisionId, TimerPaused.make({ step: 0 })),
                theirs.get(prep.id)
              )
            )
          )
          assert.deepStrictEqual(seen.prep.progress, {
            done: [0, 1],
            timers: [{ step: 0, seconds: 2400, state: { _tag: "Paused", secondsLeft: 1800 } }]
          })
          assert.strictEqual(seen.prep.version, prep.version)
          // Nothing is ready until a dish is finished.
          assert.deepStrictEqual(yield* stock, [])
        })
      )
    )

    it.effect("tells whoever set a timer, once, when it ends", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          const prep = yield* cookSunday(content)
          yield* preps.progress(prep.id, prep.revisionId, TimerStarted.make({ step: 0 }))
          yield* preps.progress(prep.id, prep.revisionId, StepDone.make({ step: 0 }))
          yield* timeIs("2027-01-03T09:40:02Z")
          assert.deepStrictEqual(yield* told, [])
          yield* timeIs("2027-01-03T09:40:03Z")
          // Two processes ask at once.
          const both = yield* Effect.all([told, told], { concurrency: 2 })
          assert.deepStrictEqual(both.flat(), [[cook.memberId, "2027-01-03T09:40:00.000Z", "Soup", "Lentil soup"]])
          assert.deepStrictEqual(yield* told, [])
        })
      )
    )

    it.effect("tells nothing of an end that was paused, moved or given up, and the new end to whoever moved it", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          const prep = yield* cookSunday(content)
          const does = (event: PrepEvent) => preps.progress(prep.id, prep.revisionId, event)
          yield* does(TimerStarted.make({ step: 0 }))
          yield* timeIs("2027-01-03T09:10:00Z")
          yield* does(TimerPaused.make({ step: 0 }))
          yield* timeIs("2027-01-03T09:41:00Z")
          assert.deepStrictEqual(yield* told, [])
          // Thirty minutes were left, and the partner goes on with it.
          yield* as(
            partner,
            Effect.flatMap(MealPrepRepository, (theirs) =>
              theirs.progress(prep.id, prep.revisionId, TimerResumed.make({ step: 0 }))
            )
          )
          yield* timeIs("2027-01-03T10:11:05Z")
          assert.deepStrictEqual(yield* told, [[partner.memberId, "2027-01-03T10:11:00.000Z", "Soup", "Lentil soup"]])
          // More time, and then the cooking ends before it does.
          yield* does(TimerSet.make({ step: 0, secondsLeft: 300 }))
          yield* byChef(preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [], end: true }))
          yield* timeIs("2027-01-03T10:16:10Z")
          assert.deepStrictEqual(yield* told, [])
        })
      )
    )

    const standing: PrepClock = { step: 0, seconds: 2400, state: { _tag: "Paused", secondsLeft: 2400 } }

    const stopped: readonly {
      readonly name: string
      readonly event: PrepEvent
      readonly left: readonly PrepClock[]
    }[] = [
      { name: "cancelled", event: TimerStopped.make({ step: 0 }), left: [] },
      { name: "reset", event: TimerReset.make({ step: 0 }), left: [standing] },
      {
        name: "paused",
        event: TimerPaused.make({ step: 0 }),
        left: [{ step: 0, seconds: 2700, state: { _tag: "Paused", secondsLeft: 2100 } }]
      }
    ]
    for (const { event, left, name } of stopped) {
      it.effect(`tells nothing of a timer that was ${name}, by two devices at once, and keeps the steps done`, () =>
        as(
          cook,
          Effect.gen(function* () {
            const preps = yield* MealPrepRepository
            const { content } = yield* freshWeek
            const prep = yield* cookSunday(content)
            const does = (said: PrepEvent) => preps.progress(prep.id, prep.revisionId, said)
            const partnerDoes = (said: PrepEvent) =>
              as(
                partner,
                Effect.flatMap(MealPrepRepository, (theirs) => theirs.progress(prep.id, prep.revisionId, said))
              )
            yield* does(TimerStarted.make({ step: 0 }))
            yield* does(StepDone.make({ step: 0 }))
            // Longer than the step says, which a reset takes back.
            yield* does(TimerSet.make({ step: 0, secondsLeft: 2700 }))
            yield* timeIs("2027-01-03T09:10:00Z")
            yield* Effect.all([does(event), partnerDoes(event)], { concurrency: "unbounded" })
            assert.deepStrictEqual((yield* preps.get(prep.id)).prep.progress, { done: [0], timers: left })
            // Neither at its first end nor at the one it was moved to.
            yield* timeIs("2027-01-03T09:40:05Z")
            assert.deepStrictEqual(yield* told, [])
            yield* timeIs("2027-01-03T09:45:05Z")
            assert.deepStrictEqual(yield* told, [])
          })
        )
      )
    }

    it.effect("tells whoever started a timer again, after a reset and after it was cancelled", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          const prep = yield* cookSunday(content)
          const does = (event: PrepEvent) => preps.progress(prep.id, prep.revisionId, event)
          const partnerStarts = as(
            partner,
            Effect.flatMap(MealPrepRepository, (theirs) =>
              theirs.progress(prep.id, prep.revisionId, TimerStarted.make({ step: 0 }))
            )
          )
          yield* does(TimerStarted.make({ step: 0 }))
          yield* does(TimerReset.make({ step: 0 }))
          yield* timeIs("2027-01-03T09:10:00Z")
          // Both say so; the clock counts from the first.
          yield* partnerStarts
          yield* does(TimerStarted.make({ step: 0 }))
          yield* timeIs("2027-01-03T09:50:05Z")
          assert.deepStrictEqual(yield* told, [[partner.memberId, "2027-01-03T09:50:00.000Z", "Soup", "Lentil soup"]])
          yield* does(TimerStopped.make({ step: 0 }))
          yield* timeIs("2027-01-03T10:00:00Z")
          yield* does(TimerStarted.make({ step: 0 }))
          yield* timeIs("2027-01-03T10:40:05Z")
          assert.deepStrictEqual(yield* told, [[cook.memberId, "2027-01-03T10:40:00.000Z", "Soup", "Lentil soup"]])
        })
      )
    )

    it.effect("clears all timers from two devices, and tells only of the one started meanwhile", () =>
      as(
        cook,
        Effect.gen(function* () {
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          const timed = { title: "Bake", actions: [{ text: "Bake." }], minutes: 5, dishes: [1] }
          const prep = yield* cookSunday({
            ...content,
            steps: [
              ...content.steps,
              { ...timed, timer: { name: "Cutlets", seconds: 1200 } },
              { ...timed, title: "Rest", timer: { name: "Resting", seconds: 1500 } }
            ]
          })
          const does = (event: PrepEvent) => preps.progress(prep.id, prep.revisionId, event)
          yield* does(TimerStarted.make({ step: 0 }))
          yield* does(TimerStarted.make({ step: 2 }))
          const clearing = clearingTimers((yield* preps.get(prep.id)).prep.progress)
          yield* does(TimerStarted.make({ step: 3 }))
          const clears = Effect.flatMap(MealPrepRepository, (from) =>
            Effect.forEach(clearing, (event) => from.progress(prep.id, prep.revisionId, event))
          )
          yield* Effect.all([clears, as(partner, clears)], { concurrency: "unbounded" })
          assert.deepStrictEqual(
            (yield* preps.get(prep.id)).prep.progress.timers.map(({ step }) => step),
            [3]
          )
          yield* timeIs("2027-01-03T09:20:05Z")
          assert.deepStrictEqual(yield* told, [])
          yield* timeIs("2027-01-03T09:25:05Z")
          assert.deepStrictEqual(yield* told, [[cook.memberId, "2027-01-03T09:25:00.000Z", "Resting", "Cutlets"]])
          yield* timeIs("2027-01-03T09:40:05Z")
          assert.deepStrictEqual(yield* told, [])
        })
      )
    )

    it.effect("tells nothing when the release before cancelled the timer, when it is late, or to who has left", () =>
      as(
        cook,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          const prep = yield* cookSunday(content)
          const starts = Effect.andThen(
            sql`UPDATE meal_preps SET progress = '{"done": [], "timers": []}' WHERE id = ${prep.id}`,
            preps.progress(prep.id, prep.revisionId, TimerStarted.make({ step: 0 }))
          )
          yield* starts
          // It writes only the progress, and knows nothing of who set what.
          yield* sql`UPDATE meal_preps SET progress = '{"done": [], "timers": []}' WHERE id = ${prep.id}`
          yield* timeIs("2027-01-03T09:40:05Z")
          assert.deepStrictEqual(yield* told, [])

          yield* starts
          yield* timeIs("2027-01-03T10:25:05Z")
          assert.deepStrictEqual(yield* told, [])

          yield* starts
          yield* timeIs("2027-01-03T11:05:10Z")
          yield* sql`UPDATE members SET left_at = now() WHERE id = ${cook.memberId}`
          assert.deepStrictEqual(yield* told, [])
          yield* sql`UPDATE members SET left_at = NULL WHERE id = ${cook.memberId}`
          assert.strictEqual((yield* told).length, 1)
        })
      )
    )

    it.effect("says what the plan changed before cooking, and leaves those meals alone", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, cutlets, thursday, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const plans = yield* PlanRepository
          const prep = yield* cookSunday(content)
          yield* byChef(plans.removeSlot(tuesday.id, tuesday.version))
          yield* byChef(
            plans.updateSlot(thursday.id, thursday.version, { ...thursday, recipeId: Option.some(cutlets.id) })
          )
          const { meals } = yield* preps.get(prep.id)
          assert.deepStrictEqual(
            planChanges(prep, meals).map(({ _tag }) => _tag),
            ["MealRemoved", "RecipeReplaced"]
          )
          const done = yield* byChef(
            preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [dish(0)], end: false })
          )
          assert.deepStrictEqual(done.leftOut, [
            { dish: 0, slotId: tuesday.id, reason: "removed" },
            { dish: 0, slotId: thursday.id, reason: "otherRecipe" }
          ])
          assert.deepStrictEqual(yield* slotNow(thursday), ["Uncooked", []])
          assert.deepStrictEqual(
            (yield* stock).map(([name, amount]) => [name, amount]),
            [["Lentil soup", 5]]
          )
        })
      )
    )

    it.effect("says what the plan changed after cooking", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, monday, thursday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const plans = yield* PlanRepository
          const prep = yield* cookSunday(content)
          yield* byChef(preps.finish(prep.id, { revisionId: prep.revisionId, dishes: [dish(0), dish(1)], end: false }))
          const held = Option.getOrThrow(yield* plans.forWeek(week)).slots
          const version = held.find(({ id }) => id === thursday.id)?.version ?? thursday.version
          yield* byChef(plans.updateSlot(thursday.id, version, { ...thursday, day: 4, servings: 3 }))
          const { meals, prep: after } = yield* preps.get(prep.id)
          assert.deepStrictEqual(
            planChanges(after, meals).map(({ _tag, meal }) => [_tag, meal.slotId]),
            [
              ["MealMoved", thursday.id],
              ["ServingsChanged", thursday.id]
            ]
          )
          assert.deepStrictEqual(yield* slotNow(monday), ["Prepped", [4]])
        })
      )
    )

    it.effect("counts from the day it was really cooked, which cannot be still to come", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, monday, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const request = { revisionId: prep.revisionId, dishes: [dish(0), dish(1)], end: false }
          const early = yield* Effect.flip(byChef(preps.finish(prep.id, { ...request, cookedOn: date("2027-01-04") })))
          assert.strictEqual(early._tag, "CookedInFuture")

          yield* timeIs("2027-01-05T09:00:00Z")
          const done = yield* byChef(preps.finish(prep.id, request))
          assert.deepStrictEqual(done.leftOut, [{ dish: 1, slotId: monday.id, reason: "past" }])
          assert.deepStrictEqual(yield* slotNow(monday), ["Uncooked", []])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Cooked", [2]])
          // The soup keeps in the fridge until Thursday now.
          assert.deepStrictEqual(yield* stock, [
            ["Breaded cutlets, raw", 4, "fridge", "2027-01-05"],
            ["Lentil soup", 5, "fridge", "2027-01-05"]
          ])
        })
      )
    )

    it.effect("makes extra for no planned meal, which nothing holds", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const plans = yield* PlanRepository
          const prep = yield* cookSunday({
            ...content,
            dishes: [{ name: "Stock", foods: [{ name: "Stock", unit: "ml", meals: [], extra: 2000, keeps }] }],
            steps: [{ ...steps[0], dishes: [0] }]
          })
          assert.deepStrictEqual(prep.covers, [])
          const done = yield* byChef(
            preps.finish(prep.id, {
              revisionId: prep.revisionId,
              cookedOn: date("2027-01-02"),
              dishes: [{ dish: 0, places: [{ food: 0, place: "freezer" }] }],
              end: false
            })
          )
          assert.isTrue(Option.isSome(done.prep.archivedAt))
          assert.deepStrictEqual(yield* stock, [["Stock", 2000, "freezer", "2027-01-02"]])
          assert.deepStrictEqual(yield* plans.holds, [])
        })
      )
    )

    it.effect("is ended early, continued, and started over without counting a dish twice", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content, monday, tuesday } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const { revisionId } = prep
          yield* preps.progress(prep.id, revisionId, StepDone.make({ step: 0 }))
          const stopped = yield* byChef(preps.finish(prep.id, { revisionId, dishes: [dish(0)], end: true }))
          assert.isTrue(Option.isSome(stopped.prep.archivedAt))
          assert.deepStrictEqual(yield* slotNow(monday), ["Uncooked", []])
          assert.strictEqual(
            (yield* Effect.flip(preps.progress(prep.id, revisionId, StepDone.make({ step: 1 }))))._tag,
            "MealPrepArchived"
          )
          const late = preps.finish(prep.id, { revisionId, dishes: [dish(1)], end: false })
          assert.strictEqual((yield* Effect.flip(byChef(late)))._tag, "MealPrepArchived")

          const resumed = yield* byChef(preps.resume(prep.id))
          assert.deepStrictEqual([Option.isNone(resumed.prep.archivedAt), resumed.prep.progress.done], [true, [0]])
          assert.strictEqual((yield* byChef(preps.resume(prep.id))).prep.version, resumed.prep.version)

          const over = yield* byChef(preps.startOver(prep.id))
          assert.deepStrictEqual(over.prep.progress, { done: [], timers: [] })
          assert.deepStrictEqual(yield* stock, [soupMade])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Cooked", [2]])

          const all = yield* byChef(preps.finish(prep.id, { revisionId, dishes: [dish(0), dish(1)], end: false }))
          assert.isTrue(Option.isSome(all.prep.archivedAt))
          assert.deepStrictEqual(yield* stock, [cutletsMade, soupMade])
          assert.deepStrictEqual(yield* slotNow(tuesday), ["Cooked", [2]])

          // Everything was put away; starting over still counts nothing twice.
          yield* byChef(preps.startOver(prep.id))
          yield* byChef(preps.finish(prep.id, { revisionId, dishes: [dish(0), dish(1)], end: true }))
          assert.deepStrictEqual(yield* stock, [cutletsMade, soupMade])
        })
      )
    )

    it.effect("is not continued once another MealPrep cooks its meals", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const ended = yield* turn(preps.end(prep.id))
          const other = yield* cookSunday(content)
          for (const refused of [preps.resume(prep.id), preps.startOver(prep.id)]) {
            const error = yield* Effect.flip(byChef(refused))
            assert.strictEqual(error._tag, "MealPrepInvalid")
          }
          assert.strictEqual((yield* Effect.flip(undo(ended.id)))._tag, "UndoConflict")
          yield* byChef(preps.end(other.id))
          yield* byChef(preps.resume(prep.id))
        })
      )
    )

    it.effect("is found in the archive by the words of its title and dishes", () =>
      as(
        cook,
        Effect.gen(function* () {
          const { content } = yield* freshWeek
          const preps = yield* MealPrepRepository
          const prep = yield* cookSunday(content)
          const titles = (archived: boolean, ...words: readonly string[]) =>
            Effect.map(preps.find({ archived, words, limit: 10 }), (found) => found.map((entry) => entry.prep.id))
          assert.deepStrictEqual(yield* titles(true), [])
          assert.deepStrictEqual(yield* titles(false, "SOUP", "sunday"), [prep.id])
          yield* byChef(preps.end(prep.id))
          assert.deepStrictEqual(yield* titles(false), [])
          assert.deepStrictEqual(yield* titles(true, "cutlets"), [prep.id])
          assert.deepStrictEqual(yield* titles(true, "cutlets", "pie"), [])
          assert.deepStrictEqual(yield* titles(true, "%"), [])
        })
      )
    )

    it.effect("is out of reach for another Household", () =>
      Effect.gen(function* () {
        const { content, prep } = yield* as(
          cook,
          Effect.gen(function* () {
            const { content } = yield* freshWeek
            return { content, prep: yield* cookSunday(content) }
          })
        )
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const preps = yield* MealPrepRepository
            const { id, revisionId, version } = prep
            const tags = yield* Effect.all([
              Effect.flip(preps.get(id)),
              Effect.flip(byChef(preps.change(id, version, { title: "Mine" }))),
              Effect.flip(preps.progress(id, revisionId, StepDone.make({ step: 0 }))),
              Effect.flip(byChef(preps.finish(id, { revisionId, dishes: [dish(0)], end: true }))),
              Effect.flip(byChef(preps.end(id))),
              Effect.flip(byChef(preps.resume(id))),
              Effect.flip(byChef(preps.startOver(id)))
            ])
            assert.deepStrictEqual(
              tags.map(({ _tag }) => _tag),
              tags.map(() => "NotFound")
            )
            assert.deepStrictEqual(yield* preps.active, [])
            assert.deepStrictEqual(yield* preps.find({ archived: false, words: [], limit: 10 }), [])
            const theirs = yield* Effect.flip(byChef(preps.create(input(content), sunday)))
            assert.deepStrictEqual(
              [...new Set(theirs.problems.map(({ _tag }) => _tag))],
              // A neighbour has neither the meals nor the Recipes.
              ["MealNotFound"]
            )
          })
        )
        assert.deepStrictEqual(
          (yield* as(
            cook,
            Effect.flatMap(MealPrepRepository, (preps) => preps.get(prep.id))
          )).prep,
          prep
        )
      })
    )

    it.effect("loses what it said some time after its turn was undone, and only then", () =>
      as(
        cook,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const preps = yield* MealPrepRepository
          const { content } = yield* freshWeek
          yield* purgeExpired
          const made = yield* turn(preps.create(input(content), sunday))
          const { id } = made.result.prep
          const undone = yield* undo(made.id)
          const kept = sql<{ kept: boolean }>`
            SELECT content IS NOT NULL AND covers IS NOT NULL AS kept FROM meal_prep_revisions WHERE meal_prep_id = ${id}
          `
          yield* sql`UPDATE meal_preps SET deleted_at = now() - interval '8 days' WHERE id = ${id}`
          yield* purgeExpired
          assert.deepStrictEqual(yield* kept, [{ kept: true }])
          yield* sql`
            UPDATE agent_checkpoints SET closed_at = now() - interval '8 days'
            WHERE id IN (${made.id}, ${undone.undoCheckpointId})
          `
          assert.strictEqual((yield* purgeExpired).mealPrepRevisionsPurged, 1)
          assert.deepStrictEqual(yield* kept, [{ kept: false }])
        })
      )
    )
  })
})
