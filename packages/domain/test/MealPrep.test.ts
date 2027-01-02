import { assert, describe, it } from "@effect/vitest"
import { DateTime, Option, Result, Schema } from "effect"
import {
  afterPreps,
  carryProgress,
  clearingTimers,
  cookingDay,
  editMealPrep,
  finishDish,
  HouseholdId,
  IsoDate,
  MealPrep,
  MealPrepId,
  MealPrepInput,
  MealPrepRevisionId,
  MealSlot,
  MealSlotId,
  nextPrepStep,
  passFinished,
  noProgress,
  PantryItem,
  planChanges,
  type PlannedMeal,
  type PrepKitchen,
  type PrepClock,
  PrepEvent,
  PrepProgress,
  PrepStep,
  prepShopping,
  prepStorage,
  prepTimeline,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  Servings,
  shopForMeals,
  withPrepEvent,
  writeMealPrep
} from "../src/index.ts"

const uuid = (last: string) => `0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d${last}`
const date = (text: string) => IsoDate.make(text)
const sunday = date("2027-01-03")

const soup = { recipeId: RecipeId.make(uuid("aa01")), revisionId: RecipeRevisionId.make(uuid("ab01")) }
const schnitzel = { recipeId: RecipeId.make(uuid("aa02")), revisionId: RecipeRevisionId.make(uuid("ab02")) }

const meal = (last: string, on: string, recipe: typeof soup, rest: Partial<PlannedMeal> = {}): PlannedMeal => ({
  slotId: MealSlotId.make(uuid(last)),
  date: date(on),
  meal: "dinner",
  recipeId: Option.some(recipe.recipeId),
  revisionId: Option.some(recipe.revisionId),
  servings: Servings.make(2),
  eatenBy: { _tag: "Everyone" },
  state: "Uncooked",
  eaten: false,
  ...rest
})

const monday = meal("0001", "2027-01-04", schnitzel)
const wednesday = meal("0003", "2027-01-06", soup)
const friday = meal("0005", "2027-01-08", soup)
const plan = [monday, wednesday, friday]

const planned = (...meals: readonly PlannedMeal[]) => new Map(meals.map((entry) => [entry.slotId, entry]))

const kitchen = (rest: Partial<PrepKitchen> = {}): PrepKitchen => ({
  cookOn: sunday,
  meals: planned(...plan),
  recipes: new Map([
    [soup.recipeId, { revisionId: soup.revisionId, ingredients: 2 }],
    [schnitzel.recipeId, { revisionId: schnitzel.revisionId, ingredients: 2 }]
  ]),
  elsewhere: new Map(),
  ...rest
})

/** Soup for two meals, breaded cutlets to finish on Monday, and a sauce for no meal yet. */
const sample = {
  title: "Sunday cooking",
  overview: "Two dinners and a sauce for the freezer.",
  equipment: [{ name: "Large pot", count: 2 }],
  storingMinutes: 15,
  dishes: [
    {
      name: "Lentil soup",
      foods: [
        {
          name: "Lentil soup",
          unit: "piece",
          meals: [{ slotId: wednesday.slotId, quantity: 2 }],
          keeps: [
            { place: "fridge", days: 3 },
            { place: "freezer", days: 90 }
          ],
          howToUse: "Reheat until it bubbles."
        },
        {
          name: "Lentil soup, frozen",
          unit: "piece",
          meals: [{ slotId: friday.slotId, quantity: 2 }],
          keeps: [{ place: "freezer", days: 90 }],
          howToUse: "Thaw overnight, then reheat.",
          containers: { together: "1", apart: "2" }
        }
      ]
    },
    {
      name: "Schnitzel",
      foods: [
        {
          name: "Breaded schnitzels, raw",
          unit: "piece",
          meals: [{ slotId: monday.slotId, quantity: 4 }],
          keeps: [
            { place: "fridge", days: 1 },
            { place: "freezer", days: 60 }
          ]
        }
      ],
      finishing: [
        { text: "Fry.", timerSeconds: 240, uses: [{ ingredient: 1, amount: { quantity: 150, unit: "ml" } }] }
      ],
      minutesOnTheDay: 12,
      doneAhead: "Breaded.",
      differs: "Breaded a day ahead."
    },
    {
      name: "Tomato sauce",
      foods: [{ name: "Tomato sauce", unit: "ml", meals: [], extra: 900, keeps: [{ place: "freezer", days: 90 }] }]
    }
  ],
  steps: [
    {
      section: "Get it all going",
      title: "Chop the onions",
      actions: [{ text: "Chop them finely." }],
      minutes: 10,
      dishes: [0],
      uses: [
        {
          food: "Onion",
          dishes: [
            { dish: 0, amount: { quantity: 1, unit: "piece" } },
            { dish: 2, amount: { quantity: 2, unit: "piece" } }
          ]
        }
      ]
    },
    {
      title: "Start the sauce",
      actions: [{ text: "Simmer it." }],
      minutes: 5,
      dishes: [2],
      uses: [
        { food: "onion", fromStep: 0, dishes: [{ dish: 2 }], note: "the bigger pile" },
        { food: "Tomatoes", dishes: [{ dish: 2, amount: { quantity: 1, unit: "kg" } }] }
      ],
      heat: { _tag: "Hob", level: "low" },
      doneWhen: "A spoon leaves a trail.",
      timer: { name: "Sauce", seconds: 2700, where: "Big pot", atEnd: "Take it off the heat" }
    },
    {
      title: "Bread the schnitzels",
      actions: [{ text: "Flour, egg, crumbs." }],
      minutes: 15,
      dishes: [1],
      uses: [{ food: "Pork", dishes: [{ dish: 1, amount: { quantity: 600, unit: "g" } }] }]
    },
    {
      section: "Bring it together",
      title: "Pack it all",
      actions: [{ text: "Cool and pack." }],
      minutes: 10,
      dishes: [0, 1, 2],
      waitsFor: [1]
    }
  ]
}

const input = Schema.decodeUnknownSync(MealPrepInput)(sample)

const write = (changes: Partial<MealPrepInput> = {}, rest: Partial<PrepKitchen> = {}) =>
  writeMealPrep({ ...input, ...changes }, kitchen(rest))

const problemsOf = (result: ReturnType<typeof write>) =>
  Result.isFailure(result) ? result.failure.problems.map(({ _tag }) => _tag) : []

const prepOf = (rest: Partial<MealPrep> = {}): MealPrep => ({
  id: MealPrepId.make(uuid("ac01")),
  householdId: HouseholdId.make(uuid("ad01")),
  cookOn: sunday,
  revisionId: MealPrepRevisionId.make(uuid("ae01")),
  ...Result.getOrThrow(write()),
  origin: "chef",
  progress: noProgress,
  archivedAt: Option.none(),
  version: Schema.decodeUnknownSync(MealPrep.fields.version)(0),
  ...rest
})

const finishedOn = (dish: number, cookedOn: string) => ({ dish, cookedOn: date(cookedOn), stored: [] })

describe("writing a MealPrep", () => {
  it("takes each dish's Recipe from its meals, and a step's dishes from what goes into them", () => {
    const { content, covers } = Result.getOrThrow(write())
    assert.deepStrictEqual(
      content.dishes.map(({ recipeId }) => Option.getOrNull(recipeId)),
      [soup.recipeId, schnitzel.recipeId, null]
    )
    assert.deepStrictEqual(content.steps[0]?.dishes, [0, 2])
    assert.deepStrictEqual(
      covers.map(({ slotId, servings }) => [slotId, servings]),
      [
        [wednesday.slotId, 2],
        [friday.slotId, 2],
        [monday.slotId, 2]
      ]
    )
  })

  it("keeps its content through its schema", () => {
    const prep = prepOf()
    assert.deepStrictEqual(Schema.decodeUnknownSync(MealPrep)(Schema.encodeSync(MealPrep)(prep)), prep)
  })

  it("says everything wrong with the meals at once", () => {
    const gone = write(
      {},
      { meals: planned({ ...monday, state: "Cooked" }, { ...wednesday, recipeId: Option.none() }) }
    )
    assert.deepStrictEqual(problemsOf(gone), ["OtherRecipe", "MealNotFound", "MealAlreadyMade"])
    const taken = write(
      {},
      { cookOn: date("2027-01-05"), elsewhere: new Map([[friday.slotId, MealPrepId.make(uuid("ac09"))]]) }
    )
    assert.deepStrictEqual(problemsOf(taken), ["MealInOtherPrep", "MealBeforeCooking"])
  })

  it("takes food that keeps too short a time for its meal, which is only a warning", () => {
    assert.isTrue(Result.isSuccess(write({}, { cookOn: date("2026-10-01") })))
  })

  it("refuses steps that name what is not there", () => {
    const steps = input.steps.map((step, index) =>
      index === 0 ? { ...step, dishes: [7], uses: [], waitsFor: [0] } : index === 3 ? { ...step, waitsFor: [0] } : step
    )
    assert.deepStrictEqual(problemsOf(write({ steps })), ["UnknownDish", "NotEarlier", "NoTimer"])
  })

  it("refuses a dish no step cooks and one that makes nothing", () => {
    const [first] = input.dishes
    assert.isDefined(first)
    const empty = {
      name: "Air",
      foods: [{ name: "Air", unit: "g" as const, meals: [], keeps: first.foods[0]?.keeps ?? [] }]
    }
    assert.deepStrictEqual(problemsOf(write({ dishes: [...input.dishes, empty] })), ["NothingMade", "DishWithoutStep"])
    assert.deepStrictEqual(problemsOf(write({ dishes: [...input.dishes.slice(0, 2), first] })), [
      "MealTwice",
      "MealTwice"
    ])
  })
})

describe("changing a MealPrep", () => {
  const later = { ...wednesday, servings: Servings.make(4) }
  const now = kitchen({ meals: planned(monday, later, friday) })

  it("keeps the plan it was written for until its dishes are written anew", () => {
    const prep = prepOf()
    const renamed = Result.getOrThrow(editMealPrep(prep, { title: "Cooking", overview: null }, now))
    assert.strictEqual(renamed.content.title, "Cooking")
    assert.isUndefined(renamed.content.overview)
    assert.deepStrictEqual(renamed.covers, prep.covers)
    const rewritten = Result.getOrThrow(editMealPrep(prep, { dishes: input.dishes }, now))
    assert.strictEqual(rewritten.covers[0]?.servings, 4)
    assert.deepStrictEqual(planChanges({ ...prep, ...rewritten }, now.meals), [])
  })

  it("keeps a finished dish through a change, wherever it moves, and refuses to alter it", () => {
    const prep = prepOf({ finished: [finishedOn(1, "2027-01-03")] })
    const cooked = kitchen({ meals: planned({ ...monday, state: "Prepped" }, wednesday, friday) })
    const [first, second, third] = input.dishes
    assert.isDefined(first)
    assert.isDefined(second)
    assert.isDefined(third)
    const swapped = editMealPrep(prep, { dishes: [second, first, third], steps: input.steps }, cooked)
    assert.deepStrictEqual(Result.getOrThrow(swapped).finished, [finishedOn(0, "2027-01-03")])
    const altered = editMealPrep(prep, { dishes: [first, { ...second, name: "Cutlet" }, third] }, cooked)
    assert.deepStrictEqual(problemsOf(altered), ["MealAlreadyMade", "FinishedDishChanged"])
  })

  it("carries what was done to the steps that read the same", () => {
    const { steps } = prepOf().content
    const clock = { step: 1, seconds: 2700, state: { _tag: "Paused" as const, secondsLeft: 60 } }
    const progress: PrepProgress = { done: [0, 1], timers: [clock] }
    const [first, second, ...rest] = steps
    assert.isDefined(first)
    assert.isDefined(second)
    const extra = { ...first, title: "Wash the pots" }
    const after = [extra, second, ...rest]
    assert.deepStrictEqual(carryProgress(steps, after, progress), { done: [1], timers: progress.timers })
  })
})

describe("the plan changing after a MealPrep was written", () => {
  const tags = (finished: MealPrep["finished"], ...meals: readonly PlannedMeal[]) =>
    planChanges(prepOf({ finished }), planned(...meals)).map(({ _tag, meal: { slotId } }) => [_tag, slotId])

  it("finds nothing while the plan is the same", () => {
    assert.deepStrictEqual(tags([], ...plan), [])
  })

  it("says what differs for each meal", () => {
    const other = { ...friday, recipeId: Option.some(schnitzel.recipeId) }
    const moved = { ...wednesday, date: date("2027-01-07"), servings: Servings.make(3) }
    const revised = { ...monday, revisionId: Option.some(RecipeRevisionId.make(uuid("ab09"))) }
    assert.deepStrictEqual(tags([], revised, moved, other), [
      ["MealMoved", wednesday.slotId],
      ["ServingsChanged", wednesday.slotId],
      ["RecipeReplaced", friday.slotId],
      ["RecipeChanged", monday.slotId]
    ])
    assert.deepStrictEqual(tags([], monday, { ...wednesday, state: "Cooked" }), [
      ["MadeBefore", wednesday.slotId],
      ["MealRemoved", friday.slotId]
    ])
  })

  it("after cooking, minds who eats but not what the food was made from", () => {
    const eaten = { ...wednesday, state: "Cooked" as const, eaten: true }
    const fewer = { ...friday, state: "Cooked" as const, servings: Servings.make(1), revisionId: Option.none() }
    assert.deepStrictEqual(tags([finishedOn(0, "2027-01-03")], monday, eaten, fewer), [
      ["ServingsChanged", friday.slotId]
    ])
  })
})

describe("cooking a MealPrep", () => {
  const { content } = prepOf()
  const { steps } = content
  const now = DateTime.makeUnsafe("2027-01-03T10:00:00Z")

  it("lets timers run beside the next steps, and waits only where a step says so", () => {
    const timeline = prepTimeline(content)
    assert.deepStrictEqual(
      timeline.steps.map(({ starts, ends, timerEnds }) => [starts, ends, Option.getOrNull(timerEnds)]),
      [
        [0, 10, null],
        [10, 15, 60],
        [15, 30, null],
        [60, 70, null]
      ]
    )
    assert.strictEqual(timeline.handsOnMinutes, 55)
    assert.strictEqual(timeline.totalMinutes, 85)
  })

  const add = (progress: PrepProgress, event: PrepEvent, at = now) =>
    Result.getOrThrow(withPrepEvent(steps, progress, event, at))
  const done = (step: number) => PrepEvent.cases.StepDone.make({ step })

  it("adds up what two devices say, in any order and however often", () => {
    const one = add(add(noProgress, done(0)), done(2))
    const other = add(add(add(noProgress, done(2)), done(0)), done(2))
    assert.deepStrictEqual(one, other)
    assert.deepStrictEqual(one.done, [0, 2])
    assert.deepStrictEqual(add(one, PrepEvent.cases.StepReopened.make({ step: 2 })).done, [0])
  })

  it("pauses, resumes and sets a timer, the same however often it is said", () => {
    const at = (minutes: number) => DateTime.add(now, { minutes })
    const running = add(noProgress, PrepEvent.cases.TimerStarted.make({ step: 1 }))
    const paused = add(running, PrepEvent.cases.TimerPaused.make({ step: 1 }), at(15))
    assert.deepStrictEqual(paused.timers[0]?.state, { _tag: "Paused", secondsLeft: 1800 })
    assert.deepStrictEqual(add(paused, PrepEvent.cases.TimerPaused.make({ step: 1 }), at(20)), paused)
    const resumed = add(paused, PrepEvent.cases.TimerResumed.make({ step: 1 }), at(20))
    assert.deepStrictEqual(resumed.timers[0]?.state, { _tag: "Running", endsAt: at(50) })
    assert.deepStrictEqual(add(resumed, PrepEvent.cases.TimerResumed.make({ step: 1 }), at(30)), resumed)
    const longer = PrepEvent.cases.TimerSet.make({ step: 1, secondsLeft: 3000 })
    assert.deepStrictEqual(add(add(resumed, longer, at(20)), longer, at(20)).timers, [
      { step: 1, seconds: 3000, state: { _tag: "Running", endsAt: at(70) } }
    ])
    assert.deepStrictEqual(add(noProgress, longer), noProgress)
  })

  it("keeps a running timer's start", () => {
    const start = PrepEvent.cases.TimerStarted.make({ step: 1 })
    const running = add(noProgress, start)
    assert.deepStrictEqual(add(running, start, DateTime.add(now, { minutes: 5 })), running)
    assert.deepStrictEqual(add(running, PrepEvent.cases.TimerStopped.make({ step: 1 })), noProgress)
    const none = withPrepEvent(steps, noProgress, PrepEvent.cases.TimerStarted.make({ step: 0 }), now)
    assert.isTrue(Result.isFailure(none) && none.failure.part === "timer")
  })

  const { StepDone, TimerPaused, TimerReset, TimerResumed, TimerSet, TimerStarted, TimerStopped } = PrepEvent.cases
  const later = (minutes: number) => DateTime.add(now, { minutes })
  const wholeAgain: PrepClock = { step: 1, seconds: 2700, state: { _tag: "Paused", secondsLeft: 2700 } }

  it("resets a timer to its step's own length, standing still, the same however often it is said", () => {
    const reset = TimerReset.make({ step: 1 })
    const longer = add(
      add(noProgress, TimerStarted.make({ step: 1 })),
      TimerSet.make({ step: 1, secondsLeft: 5000 }),
      later(5)
    )
    const paused = add(longer, TimerPaused.make({ step: 1 }), later(10))
    for (const before of [longer, paused]) {
      const once = add(before, reset, later(12))
      assert.deepStrictEqual(once.timers, [wholeAgain])
      assert.deepStrictEqual(add(once, reset, later(20)), once)
    }
    // One that another device cancelled stays cancelled.
    assert.deepStrictEqual(add(noProgress, reset), noProgress)
    const none = withPrepEvent(steps, noProgress, TimerReset.make({ step: 0 }), now)
    assert.isTrue(Result.isFailure(none) && none.failure.part === "timer")
  })

  it("starts a timer again after a reset or after it was cancelled, with its whole length", () => {
    const start = TimerStarted.make({ step: 1 })
    const again: readonly PrepClock[] = [{ step: 1, seconds: 2700, state: { _tag: "Running", endsAt: later(75) } }]
    const begun = add(noProgress, start)
    for (const over of [TimerReset.make({ step: 1 }), TimerStopped.make({ step: 1 })]) {
      const started = add(add(begun, over, later(10)), start, later(30))
      assert.deepStrictEqual(started.timers, again)
      // The other device says the same a little later.
      assert.deepStrictEqual(add(started, start, later(31)), started)
    }
    const resumed = add(add(begun, TimerReset.make({ step: 1 })), TimerResumed.make({ step: 1 }), later(30))
    assert.deepStrictEqual(resumed.timers, again)
    // One paused half way goes on only when it is resumed.
    const paused = add(begun, TimerPaused.make({ step: 1 }), later(10))
    assert.deepStrictEqual(add(paused, start, later(20)), paused)
  })

  it("leaves the steps done as they are when a timer is cancelled or reset", () => {
    const begun = add(add(noProgress, TimerStarted.make({ step: 1 })), StepDone.make({ step: 1 }))
    const stop = TimerStopped.make({ step: 1 })
    const cancelled = add(begun, stop)
    assert.deepStrictEqual(cancelled, { done: [1], timers: [] })
    assert.deepStrictEqual(add(cancelled, stop), cancelled)
    assert.deepStrictEqual(add(begun, TimerReset.make({ step: 1 })).done, [1])
  })

  it("clears every timer the cook sees, and leaves one that was started meanwhile", () => {
    const timed = steps.map((step) => ({ ...step, timer: { name: step.title, seconds: 600 } }))
    const both = (progress: PrepProgress, events: readonly PrepEvent[]) =>
      events.reduce((before, event) => Result.getOrThrow(withPrepEvent(timed, before, event, now)), progress)
    const seen = both(noProgress, [
      TimerStarted.make({ step: 0 }),
      TimerStarted.make({ step: 1 }),
      TimerPaused.make({ step: 1 }),
      StepDone.make({ step: 0 })
    ])
    const clearing = clearingTimers(seen)
    assert.deepStrictEqual(both(seen, [...clearing, ...clearing]), { done: [0], timers: [] })
    const meanwhile = both(seen, [TimerStarted.make({ step: 2 }), ...clearing])
    assert.deepStrictEqual(
      meanwhile.timers.map(({ step }) => step),
      [2]
    )
    assert.deepStrictEqual(clearingTimers(noProgress), [])
  })

  it("keeps the progress readable for an app from before timers could be reset", () => {
    // What such an app reads, written out, so that a change to PrepProgress cannot change it too.
    const Before = Schema.Struct({
      done: Schema.Array(Schema.Int),
      timers: Schema.Array(
        Schema.Struct({
          step: Schema.Int,
          seconds: Schema.Int,
          state: Schema.Union([
            Schema.Struct({ _tag: Schema.Literal("Running"), endsAt: Schema.DateTimeUtcFromString }),
            Schema.Struct({ _tag: Schema.Literal("Paused"), secondsLeft: Schema.Int })
          ])
        })
      )
    })
    const reset = add(add(noProgress, TimerStarted.make({ step: 1 })), TimerReset.make({ step: 1 }))
    for (const progress of [
      reset,
      add(reset, TimerStarted.make({ step: 1 })),
      add(reset, TimerStopped.make({ step: 1 }))
    ]) {
      const sent = Schema.encodeUnknownSync(PrepProgress)(progress)
      assert.deepStrictEqual(Schema.decodeUnknownSync(Before, { onExcessProperty: "error" })(sent), progress)
    }
  })

  it("goes on with the first step left, past those of finished dishes only", () => {
    const begun = { done: [0], timers: [] }
    assert.deepStrictEqual(nextPrepStep(prepOf({ progress: begun })), Option.some(1))
    const sauced = passFinished(steps, begun, [{ dish: 2 }], [2])
    assert.deepStrictEqual(nextPrepStep(prepOf({ progress: sauced })), Option.some(2))
    assert.deepStrictEqual(nextPrepStep(prepOf({ progress: { done: [0, 1, 2, 3], timers: [] } })), Option.none())
    // Started over: the dish put away before is cooked again, so its own steps stay.
    const again = passFinished(steps, noProgress, [{ dish: 2 }, { dish: 1 }], [1])
    assert.deepStrictEqual(again.done.includes(1), false)
  })

  it("is cooked on its day, or today once it began or is overdue", () => {
    const today = date("2027-01-02")
    assert.strictEqual(cookingDay(prepOf(), today), sunday)
    assert.strictEqual(cookingDay(prepOf({ progress: { done: [0], timers: [] } }), today), today)
    assert.strictEqual(cookingDay(prepOf(), date("2027-01-05")), "2027-01-05")
  })
})

describe("where the food goes", () => {
  const soupOn = (cookingOn: string, meals = planned(...plan)) =>
    prepStorage(prepOf(), meals, date(cookingOn))
      .slice(0, 1)
      .map(({ keepsUntil, place, tooLateFor }) => [place, keepsUntil, tooLateFor.length])

  it("follows the day it is really cooked", () => {
    assert.deepStrictEqual(soupOn("2027-01-03"), [["fridge", "2027-01-06", 0]])
    assert.deepStrictEqual(soupOn("2027-01-02"), [["freezer", "2027-04-02", 0]])
  })

  it("follows a meal that moved, and says when it comes too late", () => {
    const moved = { ...wednesday, date: date("2027-01-09") }
    assert.deepStrictEqual(soupOn("2027-01-03", planned(moved)), [["freezer", "2027-04-03", 0]])
    const far = { ...wednesday, date: date("2027-06-01") }
    assert.deepStrictEqual(soupOn("2027-01-03", planned(far)), [["freezer", "2027-04-03", 1]])
  })

  it("names the meals that come before the cooking", () => {
    const [first] = prepStorage(prepOf(), planned(...plan), date("2027-01-07"))
    assert.deepStrictEqual(first?.missed, [wednesday.slotId])
  })
})

describe("finishing a dish", () => {
  const finish = (
    dish: number,
    cookedOn = "2027-01-03",
    meals = planned(...plan),
    places = new Map<number, "fridge">()
  ) => finishDish(prepOf(), dish, date(cookedOn), places, meals, "chef")
  const summary = (result: ReturnType<typeof finish>): Record<"foods" | "ready" | "leftOut", readonly unknown[]> => {
    const { foods, leftOut, ready } = Result.getOrThrow(result)
    return {
      foods: foods.map(({ add, holds, place }) => [
        add._tag === "Add" && add.stock._tag === "Measured" ? add.stock.amount.quantity : 0,
        place,
        add._tag === "Add" ? add.homeMade?.bestBefore : undefined,
        holds.map(({ amount }) => amount.quantity)
      ]),
      ready: ready.map(({ state }) => state._tag),
      leftOut: leftOut.map(({ reason }) => reason)
    }
  }

  it("makes its meals cooked, and sets their food aside", () => {
    assert.deepStrictEqual(summary(finish(0)), {
      foods: [
        [2, "fridge", "2027-01-06", [2]],
        [2, "freezer", "2027-04-03", [2]]
      ],
      ready: ["Cooked", "Cooked"],
      leftOut: []
    })
    const [first] = Result.getOrThrow(finish(0)).ready
    assert.isTrue(first?.state._tag === "Cooked" && Option.contains(first.state.reheat, "Reheat until it bubbles."))
  })

  it("makes a dish with finishing steps prepped, for the revision they were written for", () => {
    const [first] = Result.getOrThrow(finish(1)).ready
    assert.isTrue(first?.state._tag === "Prepped" && first.state.revisionId === schnitzel.revisionId)
  })

  it("keeps extra food for nobody", () => {
    assert.deepStrictEqual(summary(finish(2)), { foods: [[900, "freezer", "2027-04-03", []]], ready: [], leftOut: [] })
  })

  it("leaves out meals the plan changed for, and keeps their food in the Pantry", () => {
    const other = { ...friday, recipeId: Option.some(schnitzel.recipeId) }
    assert.deepStrictEqual(summary(finish(0, "2027-01-03", planned(monday, other))), {
      foods: [
        [2, "fridge", "2027-01-06", []],
        [2, "freezer", "2027-04-03", []]
      ],
      ready: [],
      leftOut: ["removed", "otherRecipe"]
    })
    assert.deepStrictEqual(summary(finish(0, "2027-01-07")).leftOut, ["past"])
  })

  it("sets food aside even when it is off by its meal, and refuses a place it does not keep in", () => {
    const early = summary(finish(0, "2027-01-01", planned(...plan), new Map([[0, "fridge"]])))
    assert.deepStrictEqual(early.ready, ["Cooked", "Cooked"])
    const unknown = finish(0, "2027-01-03", planned(...plan), new Map([[1, "fridge"]]))
    assert.isTrue(Result.isFailure(unknown) && unknown.failure.part === "place")
    assert.isTrue(Result.isFailure(finish(9)))
  })
})

describe("shopping for a MealPrep", () => {
  const ingredient = (name: string, quantity: number, unit: string) => ({
    name,
    amount: { quantity, unit },
    confidence: null,
    grams: null,
    nutrition: null
  })
  const recipe = (title: string, ingredients: readonly unknown[]) => ({
    content: Schema.decodeUnknownSync(RecipeContent)({
      title,
      locale: "en",
      servings: 2,
      ingredients,
      steps: []
    }),
    macroOverride: Option.none()
  })
  const recipes = new Map([
    [soup.recipeId, recipe("Soup", [ingredient("Red lentils", 200, "g"), ingredient("Onion", 1, "piece")])],
    [schnitzel.recipeId, recipe("Schnitzel", [ingredient("Pork", 500, "g"), ingredient("Oil", 150, "ml")])]
  ])
  const slotOf = (entry: PlannedMeal, day: number, reserved: readonly unknown[] = []) =>
    Schema.decodeUnknownSync(MealSlot)({
      id: entry.slotId,
      weeklyPlanId: uuid("af01"),
      day,
      meal: entry.meal,
      recipeId: Option.getOrNull(entry.recipeId),
      servings: entry.servings,
      reserved,
      version: 0
    })
  const slots = [slotOf(monday, 0), slotOf(wednesday, 2), slotOf(friday, 4)]
  const needs = (prep: MealPrep, meals = planned(...plan), pantry: readonly PantryItem[] = [], held = slots) => {
    const shopping = prepShopping(prep, meals)
    const { items, pantry: usable } = shopForMeals(
      afterPreps(held, [shopping]),
      (id) => Option.fromUndefinedOr(recipes.get(id)),
      () => Option.map(Option.fromUndefinedOr(recipes.get(schnitzel.recipeId)), ({ content }) => content),
      pantry,
      held.flatMap((slot) => slot.reserved.map((hold) => ({ ...hold, slotId: slot.id, date: monday.date }))),
      [shopping]
    )
    return {
      week: shopping.week,
      items: items.map(({ amount, name }): readonly [string, number | null] => [
        name,
        Option.getOrNull(Option.map(amount, ({ quantity }) => quantity))
      ]),
      usable
    }
  }

  it("buys what the steps use in place of what the Recipes list, and what finishing takes", () => {
    const { items, week } = needs(prepOf())
    assert.strictEqual(week, "2027-01-04")
    assert.deepStrictEqual(items, [
      ["Onion", 3],
      ["Tomatoes", 1000],
      ["Pork", 600],
      ["Oil", 150]
    ])
  })

  it("still excludes fromStep uses from shopping even when they carry explicit amounts", () => {
    const base = prepOf()
    const steps = [
      ...base.content.steps,
      Schema.decodeUnknownSync(PrepStep)({
        title: "Saute onion",
        actions: [{ text: "Saute the chopped onion." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [
          {
            food: "Onion",
            fromStep: 0,
            dishes: [
              { dish: 0, amount: { quantity: 1, unit: "piece" } },
              { dish: 1, amount: { quantity: 2, unit: "piece" } }
            ]
          }
        ]
      })
    ]
    const withFromStepAmounts = prepOf({ content: { ...base.content, steps } })
    assert.deepStrictEqual(needs(withFromStepAmounts).items, [
      ["Onion", 3],
      ["Tomatoes", 1000],
      ["Pork", 600],
      ["Oil", 150]
    ])
  })

  it("no longer buys for a finished dish, or for a dish whose meals all went away", () => {
    assert.deepStrictEqual(needs(prepOf({ finished: [finishedOn(2, "2027-01-03")] })).items[0], ["Onion", 1])
    const gone = prepShopping(prepOf(), planned(wednesday))
    assert.deepStrictEqual(
      gone.lines.map(({ name }) => name),
      ["Onion", "Onion", "Tomatoes"]
    )
  })

  it("keeps what is left in the week it was written for, and extra for no meal in the week it is cooked", () => {
    assert.strictEqual(prepShopping(prepOf(), planned()).week, "2027-01-04")
    assert.strictEqual(prepShopping(prepOf({ covers: [] }), planned()).week, "2026-12-28")
  })

  it("counts on what its meals hold of the food it uses", () => {
    const pork = Schema.decodeUnknownSync(PantryItem)({
      id: uuid("ba01"),
      householdId: uuid("ad01"),
      name: "Pork",
      place: "freezer",
      stock: { _tag: "Measured", amount: { quantity: 600, unit: "g" } },
      version: 0
    })
    const holding = [
      slotOf(monday, 0, [{ pantryItemId: pork.id, amount: { quantity: 600, unit: "g" } }]),
      ...slots.slice(1)
    ]
    const [item] = needs(prepOf(), planned(...plan), [pork], holding).usable
    assert.isTrue(item?.stock._tag === "Measured" && item.stock.amount.quantity === 600)
  })
})
