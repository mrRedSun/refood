import { assert, describe, it, layer } from "@effect/vitest"
import {
  ChangeContext,
  FoodEstimateStore,
  FoodEstimateStoreLive,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive
} from "@refood/db"
import {
  FoodEstimator,
  FoodEstimatorUnavailable,
  HouseholdId,
  MemberId,
  type RawEstimate,
  RecipeContent
} from "@refood/domain"
import { Duration, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"
import { estimateRound, FoodEstimateSchedule } from "../src/FoodEstimates.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a12")
}

const content = Schema.decodeUnknownSync(RecipeContent)({
  title: "Сніданок",
  locale: "uk",
  servings: 2,
  ingredients: ["натто", "чурчхела"].map((name) => ({
    name,
    amount: { quantity: 100, unit: "g" },
    confidence: null,
    grams: null,
    nutrition: null
  })),
  steps: [{ text: "Подати.", timerSeconds: null }]
})

const answer: RawEstimate = {
  kcal: 210,
  proteinG: 18,
  fatG: 11,
  carbsG: 13,
  gramsPerPiece: null,
  gramsPerMl: null,
  negligible: false
}

/** Answers the first food well and the second with figures that cannot be, and records what it was asked. */
const scripted = (asked: string[][], down: { value: boolean }) =>
  Layer.succeed(FoodEstimator, {
    estimate: (questions) =>
      Effect.suspend(() => {
        asked.push(questions.map(({ name }) => name))
        return down.value
          ? Effect.fail(new FoodEstimatorUnavailable({ reason: "unreachable", cause: "test" }))
          : Effect.succeed(
              questions.map(({ name }) => Option.some(name === "натто" ? answer : { ...answer, kcal: 880 }))
            )
      })
  })

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const who of [home, neighbour]) {
    yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
    `
  }
  yield* Effect.flatMap(RecipeRepository, (recipes) => recipes.create(content)).pipe(
    Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }),
    Effect.provide(RecipeRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, home))))
  )
})

describe.skipIf(!hasTestDatabase)("the background estimates", () => {
  layer(FoodEstimateStoreLive.pipe(Layer.provideMerge(TestDatabase)))((it) => {
    const asked: string[][] = []
    const down = { value: true }
    const round = estimateRound().pipe(Effect.provide(scripted(asked, down)))

    it.effect("set up two Households", () => seed)

    it.effect("keeps asking about foods a silent model did not answer, and nothing else", () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* round, "unanswered")
        assert.strictEqual(yield* round, "unanswered")
        assert.deepStrictEqual(asked[1], asked[0])
      })
    )

    it.effect("keeps what is possible, refuses the rest, and asks neither again at once", () =>
      Effect.gen(function* () {
        down.value = false
        asked.length = 0
        assert.strictEqual(yield* round, "asked")
        assert.strictEqual(yield* round, "idle")
        assert.deepStrictEqual(
          asked.map((names) => [...names].sort()),
          [["натто", "чурчхела"]]
        )
      })
    )

    it.effect("shows a Household the estimates of its own Recipes only", () =>
      Effect.gen(function* () {
        const store = yield* FoodEstimateStore
        assert.deepStrictEqual(
          (yield* store.visibleTo(home)).map(({ name }) => name),
          ["натто"]
        )
        assert.deepStrictEqual(yield* store.visibleTo(neighbour), [])
      })
    )
  })
})

describe("the schedule", () => {
  it.effect("waits before its first call, and rests longer each time the model is silent", () => {
    const asked: string[][] = []
    const store = Layer.succeed(FoodEstimateStore, {
      everyUse: Effect.succeed([{ ingredients: content.ingredients, saved: true }]),
      visibleTo: () => Effect.succeed([]),
      answered: () => Effect.succeed([]),
      settled: () => Effect.succeed(new Set()),
      keep: () => Effect.void,
      refuse: () => Effect.void,
      allow: (wanted) => Effect.succeed(wanted),
      used: () => Effect.void
    })
    const calls = (minutes: number) => Effect.map(TestClock.adjust(Duration.minutes(minutes)), () => asked.length)
    return Effect.gen(function* () {
      assert.strictEqual(yield* calls(4), 0)
      assert.strictEqual(yield* calls(1), 1)
      // Silent at 5, 10, 15 and 23 minutes, then 16, 32 and so on apart.
      assert.strictEqual(yield* calls(55), 5)
      assert.isAtMost(yield* calls(24 * 60), 15)
    }).pipe(Effect.provide(FoodEstimateSchedule.pipe(Layer.provide([store, scripted(asked, { value: true })]))))
  })
})
