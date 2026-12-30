import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { AgentCheckpoint, ImageLicense, MealSlot } from "../src/index.ts"

const ids = {
  checkpoint: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a50",
  household: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a51",
  member: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a52",
  recipe: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a53",
  plan: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a54",
  slot: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55"
}

describe("AgentCheckpoint", () => {
  it.effect("round-trips a checkpoint with a recipe change and a cart diff", () =>
    Effect.gen(function* () {
      const stored: typeof AgentCheckpoint.Encoded = {
        id: ids.checkpoint,
        householdId: ids.household,
        authorId: ids.member,
        state: "Closed",
        entries: [
          {
            ref: { kind: "Recipe", id: ids.recipe },
            before: { title: "Борщ" },
            after: { title: "Борщ зелений" },
            versionAfter: 3
          }
        ],
        cartDiff: [{ productId: "silpo-123", from: 0, to: 2 }],
        createdAt: "2026-12-30T21:00:00.000Z"
      }
      const checkpoint = yield* Schema.decodeUnknownEffect(AgentCheckpoint)(stored)
      assert.deepStrictEqual(yield* Schema.encodeEffect(AgentCheckpoint)(checkpoint), stored)
    })
  )
})

describe("MealSlot", () => {
  it.effect("accepts Monday to Sunday only", () =>
    Effect.gen(function* () {
      const slot = { id: ids.slot, weeklyPlanId: ids.plan, meal: "dinner", recipeId: null, servings: 2, version: 0 }
      yield* Schema.decodeUnknownEffect(MealSlot)({ ...slot, day: 6 })
      const error = yield* Effect.flip(Schema.decodeUnknownEffect(MealSlot)({ ...slot, day: 7 }))
      assert.strictEqual(error._tag, "SchemaError")
    })
  )
})

describe("ImageLicense", () => {
  it.effect("refuses non-commercial and no-derivatives licenses", () =>
    Effect.gen(function* () {
      for (const license of ["CC-BY-NC", "CC-BY-ND"]) {
        const error = yield* Effect.flip(Schema.decodeUnknownEffect(ImageLicense)(license))
        assert.strictEqual(error._tag, "SchemaError")
      }
    })
  )
})
