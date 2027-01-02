import { assert, describe, layer } from "@effect/vitest"
import {
  ChatCardId,
  ChatMessage,
  ChatThreadId,
  ChatThreadStore,
  Eaters,
  everyone,
  HouseholdId,
  IsoDate,
  MemberId,
  type MealSlot,
  RecipeContent,
  type RecipeId,
  ToolCard,
  type WeekDraft
} from "@refood/domain"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  ChatThreadStoreLive,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  PlanRepository,
  PlanRepositoryLive,
  RecipeRepository,
  RecipeRepositoryLive,
  SuggestionStoreLive,
  WeekDraftStore,
  WeekDraftStoreLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const id = (index: number) => `0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d7${String(index).padStart(3, "0")}`
const home = { householdId: HouseholdId.make(id(1)), memberId: MemberId.make(id(11)) }
const partner = { householdId: home.householdId, memberId: MemberId.make(id(12)) }
const neighbour = { householdId: HouseholdId.make(id(2)), memberId: MemberId.make(id(13)) }
const thread = ChatThreadId.make(id(101))
const syrnykyCard = ChatCardId.make(id(201))
const weekCard = ChatCardId.make(id(202))
const laterWeek = ChatCardId.make(id(203))
const week = IsoDate.make("2027-01-04")

const content = (title: string): RecipeContent =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "uk",
    servings: 2,
    ingredients: [
      { name: "Сир", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: [{ text: "Засмажити.", timerSeconds: null }]
  })

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(PlanRepositoryLive, RecipeRepositoryLive, CheckpointRepositoryLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

const byMember = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" as const })

const stores = Layer.mergeAll(WeekDraftStoreLive, ChatThreadStoreLive).pipe(Layer.provideMerge(SuggestionStoreLive))

const only = (...memberIds: readonly MemberId[]) => Eaters.cases.Members.make({ memberIds })

/** The week's dishes as titles, by day and meal, with who each is for. */
const planned = Effect.gen(function* () {
  const found = yield* as(
    home,
    Effect.flatMap(PlanRepository, (plans) => plans.forWeek(week))
  )
  const slots: readonly MealSlot[] = Option.match(found, { onNone: () => [], onSome: ({ slots }) => slots })
  const titles = yield* as(
    home,
    Effect.flatMap(RecipeRepository, (recipes) =>
      Effect.forEach(slots, (slot) =>
        Option.match(slot.recipeId, {
          onNone: () => Effect.succeed("nothing"),
          onSome: (recipeId) =>
            recipes.get(recipeId).pipe(
              Effect.map((recipe) => recipe.content.title),
              Effect.orElseSucceed(() => "gone")
            )
        })
      )
    )
  )
  return slots
    .map((slot, index) => {
      const who = slot.eatenBy._tag === "Everyone" ? "all" : String(slot.eatenBy.memberIds.length)
      return `${String(slot.day)} ${slot.meal} ${titles[index] ?? ""} ${who} x${String(slot.servings)}`
    })
    .sort()
})

const recipeTitles = as(
  home,
  Effect.flatMap(RecipeRepository, (recipes) =>
    Effect.map(recipes.list({ query: Option.none(), limit: 50 }), (list) =>
      list.map((recipe) => recipe.content.title).sort()
    )
  )
)

const draftWith = (borshch: RecipeId): WeekDraft => ({
  weekStart: week,
  entries: [
    { day: 0, meal: "dinner", eatenBy: everyone, dish: { _tag: "Suggested", cardId: syrnykyCard, title: "Сирники" } },
    {
      day: 1,
      meal: "breakfast",
      eatenBy: only(home.memberId),
      dish: { _tag: "Saved", recipeId: borshch, title: "Борщ" }
    },
    {
      day: 1,
      meal: "breakfast",
      eatenBy: only(partner.memberId),
      dish: { _tag: "Suggested", cardId: syrnykyCard, title: "Сирники" }
    },
    { day: 2, meal: "lunch", eatenBy: everyone, dish: { _tag: "Note", text: "Leftovers of Monday's dinner" } },
    { day: 3, meal: "dinner", eatenBy: everyone, dish: { _tag: "Saved", recipeId: borshch, title: "Борщ" } }
  ]
})

const reply = (at: string, cards: ChatMessage["cards"]) =>
  ChatMessage.make({ author: "agent", text: "Ось тиждень.", at: DateTime.makeUnsafe(at), holdsImported: false, cards })

describe.skipIf(!hasTestDatabase)("taking over a chef's week", () => {
  layer(TestDatabase)((it) => {
    it.effect("saves the suggestions and fills the week once, as one Undo, and writes nothing on a failure", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        for (const { householdId, name } of [
          { householdId: home.householdId, name: "Home" },
          { householdId: neighbour.householdId, name: "Next door" }
        ]) {
          yield* sql`INSERT INTO households (id, name) VALUES (${householdId}, ${name})`
        }
        for (const member of [home, partner, neighbour]) {
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${member.memberId}, ${member.householdId}, ${member.memberId}, 'Sam', 'uk')
          `
        }
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, provider_session_id, shared_with_household)
          VALUES (${thread}, ${home.memberId}, ${home.householdId}, ${thread}, true)
        `
        // Monday's dinner is planned already.
        const borshch = yield* as(
          home,
          Effect.gen(function* () {
            const recipe = yield* Effect.flatMap(RecipeRepository, (recipes) => recipes.create(content("Борщ")))
            const plans = yield* PlanRepository
            const plan = yield* plans.create(week)
            yield* plans.addSlot(plan.id, { day: 0, meal: "dinner", recipeId: Option.some(recipe.id), servings: 2 })
            return recipe
          })
        ).pipe(byMember)

        const threads = yield* Effect.provide(ChatThreadStore, stores)
        const drafts = yield* Effect.provide(WeekDraftStore, stores)
        const draft = draftWith(borshch.id)
        yield* threads.append(
          home,
          thread,
          reply("2027-01-02T10:00:00Z", [
            {
              id: syrnykyCard,
              card: ToolCard.cases.Suggestion.make({
                content: content("Сирники"),
                photo: Option.none(),
                savedAs: Option.none()
              })
            },
            { id: weekCard, card: ToolCard.cases.WeekDraft.make({ draft, applied: Option.none() }) }
          ])
        )
        const before = ["0 dinner Борщ all x2"]
        assert.deepStrictEqual(yield* planned, before)

        // Only the thread's owner takes it over, even in a shared chat.
        for (const other of [partner, neighbour]) {
          const refused = yield* Effect.flip(drafts.apply(other, weekCard, { leftOut: [], taken: "keep" }))
          assert.strictEqual(refused._tag, "WeekDraftNotFound")
        }

        // Thursday left out, Monday kept: the suggestion is saved once for its two dishes.
        const kept = yield* drafts.apply(home, weekCard, { leftOut: [4], taken: "keep" })
        assert.strictEqual(kept.saved, 1)
        assert.strictEqual(kept.planned, 2)
        const filled = ["0 dinner Борщ all x2", "1 breakfast Борщ 1 x1", "1 breakfast Сирники 1 x1"]
        assert.deepStrictEqual(yield* planned, filled)
        assert.deepStrictEqual(yield* recipeTitles, ["Борщ", "Сирники"])

        // A second tap answers with the first and writes nothing.
        const again = yield* drafts.apply(home, weekCard, { leftOut: [4], taken: "keep" })
        assert.strictEqual(again.checkpointId, kept.checkpointId)
        assert.deepStrictEqual(yield* planned, filled)

        // One Undo takes back the Recipe and the dishes together.
        yield* as(
          home,
          Effect.flatMap(CheckpointRepository, (checkpoints) => checkpoints.undo(kept.checkpointId))
        )
        assert.deepStrictEqual(yield* planned, before)
        assert.deepStrictEqual(yield* recipeTitles, ["Борщ"])

        // Undone, it is taken over anew: this time Monday's dinner is replaced.
        const replaced = yield* drafts.apply(home, weekCard, { leftOut: [], taken: "replace" })
        assert.notStrictEqual(replaced.checkpointId, kept.checkpointId)
        assert.deepStrictEqual(yield* planned, [
          "0 dinner Сирники all x2",
          "1 breakfast Борщ 1 x1",
          "1 breakfast Сирники 1 x1",
          "3 dinner Борщ all x2"
        ])
        yield* as(
          home,
          Effect.flatMap(CheckpointRepository, (checkpoints) => checkpoints.undo(replaced.checkpointId))
        )
        assert.deepStrictEqual(yield* planned, before)

        // A Recipe deleted since fails the tap half way, and nothing of it stays.
        yield* as(
          home,
          Effect.flatMap(RecipeRepository, (recipes) =>
            Effect.flatMap(recipes.get(borshch.id), (current) => recipes.remove(current.id, current.version))
          )
        ).pipe(byMember)
        const stale = yield* Effect.flip(drafts.apply(home, weekCard, { leftOut: [], taken: "keep" }))
        assert.strictEqual(stale._tag, "WeekDraftStale")
        assert.deepStrictEqual(yield* planned, ["0 dinner gone all x2"])
        assert.deepStrictEqual(yield* recipeTitles, [])

        // A newer week of the chat stands in front of this one.
        yield* threads.append(
          home,
          thread,
          reply("2027-01-02T10:05:00Z", [
            { id: laterWeek, card: ToolCard.cases.WeekDraft.make({ draft, applied: Option.none() }) }
          ])
        )
        const superseded = yield* Effect.flip(drafts.apply(home, weekCard, { leftOut: [], taken: "keep" }))
        assert.strictEqual(superseded._tag, "WeekDraftSuperseded")
      })
    )
  })
})
