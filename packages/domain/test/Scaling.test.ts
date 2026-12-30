import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { RecipeContent, scaleRecipe, Servings } from "../src/index.ts"

const pancakes = Schema.decodeUnknownSync(RecipeContent)({
  title: "Сирники",
  locale: "uk",
  servings: 2,
  ingredients: [
    { name: "Сир", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null },
    {
      name: "Яйце",
      amount: { quantity: 1, unit: "piece" },
      confidence: { _tag: "Estimated", basis: "usual for 400 g of cheese" },
      grams: 55,
      nutrition: null
    },
    { name: "Сіль", amount: null, confidence: null, grams: null, nutrition: null }
  ],
  steps: [{ text: "Змішайте все.", timerSeconds: null }]
})

describe("scaleRecipe", () => {
  it("scales amounts and weights in proportion and keeps the rest", () => {
    const scaled = scaleRecipe(pancakes, Servings.make(3))
    assert.strictEqual(scaled.servings, 3)
    const [cheese, egg, salt] = scaled.ingredients
    assert.deepStrictEqual(
      Option.map(cheese?.amount ?? Option.none(), (amount) => amount.quantity),
      Option.some(600)
    )
    assert.deepStrictEqual(egg?.grams, Option.some(82.5))
    assert.deepStrictEqual(egg?.confidence, pancakes.ingredients[1]?.confidence)
    assert.isTrue(salt !== undefined && Option.isNone(salt.amount))
    assert.deepStrictEqual(scaled.steps, pancakes.steps)
  })

  it("returns the same content for the same servings", () => {
    assert.strictEqual(scaleRecipe(pancakes, pancakes.servings), pancakes)
  })

  it.prop("scaling there and back restores every amount", [Servings], ([servings]) => {
    const back = scaleRecipe(scaleRecipe(pancakes, servings), pancakes.servings)
    return back.ingredients.every((ingredient, index) => {
      const original = pancakes.ingredients[index]
      if (original === undefined) {
        return false
      }
      const quantity = Option.map(ingredient.amount, (amount) => amount.quantity)
      const expected = Option.map(original.amount, (amount) => amount.quantity)
      return Option.isNone(expected)
        ? Option.isNone(quantity)
        : Option.isSome(quantity) && Math.abs(quantity.value - expected.value) < 1e-9 * expected.value
    })
  })
})
