import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { AggregateVersion, initialVersion, nextVersion, RecipeId } from "../src/index.ts"

describe("AggregateVersion", () => {
  it("starts at zero and counts up", () => {
    assert.strictEqual(nextVersion(nextVersion(initialVersion)), 2)
  })

  it.effect("rejects negative and fractional versions", () =>
    Effect.gen(function* () {
      for (const version of [-1, 1.5]) {
        const error = yield* Effect.flip(Schema.decodeUnknownEffect(AggregateVersion)(version))
        assert.strictEqual(error._tag, "SchemaError")
      }
    })
  )
})

describe("ids", () => {
  it.effect("accept a UUID and reject anything else", () =>
    Effect.gen(function* () {
      const id = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55"
      assert.strictEqual(yield* Schema.decodeUnknownEffect(RecipeId)(id), id)
      const error = yield* Effect.flip(Schema.decodeUnknownEffect(RecipeId)("recipe-1"))
      assert.strictEqual(error._tag, "SchemaError")
    })
  )
})
