import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { AgentCheckpoint, ImageLicense, ImportStage, IsoDate, MealSlot, RecipeImage, WeeklyPlan } from "../src/index.ts"

const ids = {
  checkpoint: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a50",
  household: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a51",
  member: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a52",
  recipe: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a53",
  plan: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a54",
  slot: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55",
  connection: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a56"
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
        cart: { connectionId: ids.connection, diff: [{ productId: "silpo-123", from: 0, to: 2 }] },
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

describe("RecipeImage", () => {
  it("requires an author and a source for CC-BY and CC-BY-SA photos", () => {
    const decode = Schema.decodeUnknownExit(RecipeImage)
    const image = { mediaId: ids.recipe, source: "upload", sourceUrl: null, author: null }
    assert.strictEqual(decode({ ...image, license: "uploaded" })._tag, "Success")
    assert.strictEqual(decode({ ...image, license: "CC-BY" })._tag, "Failure")
    assert.strictEqual(
      decode({ ...image, license: "CC-BY-SA", sourceUrl: "https://commons.wikimedia.org/x", author: "Оля" })._tag,
      "Success"
    )
    assert.strictEqual(decode({ ...image, mediaId: "../etc/passwd", license: "uploaded" })._tag, "Failure")
  })
})

describe("ImportStage", () => {
  it("names the reason of a failure and what a job needs", () => {
    const decode = Schema.decodeUnknownExit(ImportStage)
    assert.strictEqual(decode({ _tag: "Failed", reason: "noRecipeFound" })._tag, "Success")
    assert.strictEqual(decode({ _tag: "Failed" })._tag, "Failure")
    assert.strictEqual(decode({ _tag: "NeedsInput", ask: "pickRecipe" })._tag, "Success")
    assert.strictEqual(decode({ _tag: "Grounding" })._tag, "Success")
  })
})

describe("dates", () => {
  it("refuses dates that do not exist and plans that do not start on a Monday", () => {
    assert.isTrue(Schema.is(IsoDate)("2026-12-28"))
    assert.isFalse(Schema.is(IsoDate)("2026-13-45"))
    assert.isFalse(Schema.is(IsoDate)("2026-02-30"))
    const plan = { id: ids.plan, householdId: ids.household, version: 0 }
    assert.strictEqual(Schema.decodeUnknownExit(WeeklyPlan)({ ...plan, weekStart: "2026-12-28" })._tag, "Success")
    assert.strictEqual(Schema.decodeUnknownExit(WeeklyPlan)({ ...plan, weekStart: "2026-12-29" })._tag, "Failure")
  })
})
