import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { checkEvidence, PositiveQuantity, recipeMacros, RecipeContent, servingMacros, type Unit } from "../src/index.ts"

const collected = {
  caption: ["Борщ на 6 порцій: 2 буряки, 300 г капусти", "Додайте 12 ст. л. цукру і 1,5 кг борошна"],
  transcript: ["add two  hundred grams of flour, then 200 g of butter"]
}

const amount = (quantity: number, unit: Unit) => ({ quantity: PositiveQuantity.make(quantity), unit })

describe("checkEvidence", () => {
  it("trusts a quote that states the amount and appears in the source, in any case or spacing", () => {
    const confidence = checkEvidence(
      { source: "caption", quote: "300 Г  капусти", amount: amount(300, "g") },
      collected,
      "x"
    )
    assert.strictEqual(confidence._tag, "FromSource")
    assert.strictEqual(
      checkEvidence({ source: "transcript", quote: "200 G of butter", amount: amount(200, "g") }, collected, "x")._tag,
      "FromSource"
    )
  })

  it("reads a decimal comma as a point", () => {
    assert.strictEqual(
      checkEvidence({ source: "caption", quote: "1.5 кг борошна", amount: amount(1.5, "kg") }, collected, "x")._tag,
      "FromSource"
    )
  })

  it.each([
    ["a different amount inside a larger number", "2 ст. л. цукру", 2],
    ["the end of a decimal", "5 кг", 5],
    ["a quote with no amount", "цукру", 12],
    ["a single word", "і", 12],
    ["an amount the quote does not state", "300 г капусти", 400]
  ] as const)("does not trust %s", (_case, quote, quantity) => {
    assert.strictEqual(
      checkEvidence({ source: "caption", quote, amount: amount(quantity, "g") }, collected, "x")._tag,
      "Estimated"
    )
  })

  it("turns a quote the source never said into an estimate with its basis", () => {
    assert.deepStrictEqual(
      checkEvidence({ source: "caption", quote: "200 г борошна", amount: amount(200, "g") }, collected, "usual amount"),
      { _tag: "Estimated", basis: "usual amount" }
    )
  })

  it("does not accept a quote found in a different source", () => {
    assert.strictEqual(
      checkEvidence({ source: "comment", quote: "2 буряки", amount: amount(2, "piece") }, collected, "x")._tag,
      "Estimated"
    )
  })
})

describe("recipeMacros", () => {
  const content = Schema.decodeUnknownSync(RecipeContent)({
    title: "Salad",
    locale: "en",
    servings: 1,
    ingredients: [{ name: "Lettuce", amount: null, confidence: null, grams: null, nutrition: null }],
    steps: []
  })

  it("uses a Member's override over the partial computed total", () => {
    assert.strictEqual(recipeMacros(content, Option.none())._tag, "Partial")
    const total = recipeMacros(content, Option.some({ kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 }))
    assert.deepStrictEqual(total, { _tag: "Complete", totals: { kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 } })
  })

  it("keeps the override when the Recipe is rolled up per serving", () => {
    const override = Option.some({ kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 })
    const twoServings = Schema.decodeUnknownSync(RecipeContent)({
      ...Schema.encodeSync(RecipeContent)(content),
      servings: 2
    })
    assert.deepStrictEqual(servingMacros(twoServings, override, PositiveQuantity.make(1)), {
      _tag: "Complete",
      totals: { kcal: 60, proteinG: 1.5, fatG: 4, carbsG: 4.5 }
    })
  })
})
