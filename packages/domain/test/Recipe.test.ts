import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { RecipeContent } from "../src/index.ts"

const borshch: typeof RecipeContent.Encoded = {
  title: "Борщ",
  locale: "uk",
  servings: 6,
  ingredients: [
    {
      name: "Буряк",
      amount: { quantity: 2, unit: "piece" },
      confidence: { _tag: "FromSource", source: "caption", quote: "2 буряки" },
      grams: 400,
      nutrition: { kcal: 43, proteinG: 1.6, fatG: 0.2, carbsG: 9.6 }
    },
    { name: "Сіль", amount: null, confidence: null, grams: null, nutrition: null }
  ],
  steps: [{ text: "Зваріть бульйон.", timerSeconds: 5400 }]
}

describe("RecipeContent", () => {
  it.effect("decodes stored content and encodes it back unchanged", () =>
    Effect.gen(function* () {
      const content = yield* Schema.decodeUnknownEffect(RecipeContent)(borshch)
      const salt = content.ingredients[1]
      assert.isTrue(salt !== undefined && Option.isNone(salt.amount))
      assert.deepStrictEqual(yield* Schema.encodeEffect(RecipeContent)(content), borshch)
    })
  )

  it.effect("lets at most three steps say why, briefly", () =>
    Effect.gen(function* () {
      const step = { text: "Обсмажте.", timerSeconds: null, why: "Так з'явиться скоринка." }
      const decode = Schema.decodeUnknownEffect(RecipeContent)
      yield* decode({ ...borshch, steps: [step, step, step, { text: "Подайте.", timerSeconds: null }] })
      for (const steps of [[step, step, step, step], [{ ...step, why: "а".repeat(201) }]]) {
        const error = yield* Effect.flip(decode({ ...borshch, steps }))
        assert.strictEqual(error._tag, "SchemaError")
      }
    })
  )

  it.effect("rejects an empty title, zero servings and an unknown confidence", () =>
    Effect.gen(function* () {
      for (const broken of [
        { ...borshch, title: "" },
        { ...borshch, servings: 0 },
        {
          ...borshch,
          ingredients: [{ ...borshch.ingredients[1], confidence: { _tag: "Guessed", basis: "x" } }]
        }
      ]) {
        const error = yield* Effect.flip(Schema.decodeUnknownEffect(RecipeContent)(broken))
        assert.strictEqual(error._tag, "SchemaError")
      }
    })
  )
})
