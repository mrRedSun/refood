import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Locale } from "../src/index.ts"

describe("Locale", () => {
  it.effect("accepts the two supported languages", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Locale)("en"), "en")
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Locale)("uk"), "uk")
    })
  )

  it.effect("rejects any other language", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Schema.decodeUnknownEffect(Locale)("ru"))
      assert.strictEqual(error._tag, "SchemaError")
    })
  )
})
