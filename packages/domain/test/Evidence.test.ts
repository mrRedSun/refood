import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  checkEvidence,
  PositiveQuantity,
  recipeMacros,
  referenceFoods,
  RecipeContent,
  servingMacros,
  type Unit
} from "../src/index.ts"

const collected = {
  caption: ["Борщ на 6 порцій: 2 буряки, 300 г капусти", "Додайте 12 ст. л. цукру і 1,5 кг борошна"],
  transcript: ["add two  hundred grams of flour, then 200 g of butter"]
}

const amount = (quantity: number, unit: Unit) => ({ quantity: PositiveQuantity.make(quantity), unit })

describe("checkEvidence", () => {
  it("trusts a quote that states the amount and appears in the source, in any case or spacing", () => {
    const confidence = checkEvidence(
      { source: "caption", quote: "300 Г  капусти", ingredient: "Капуста", amount: amount(300, "g") },
      collected,
      "x"
    )
    assert.strictEqual(confidence._tag, "FromSource")
    assert.strictEqual(
      checkEvidence(
        { source: "transcript", quote: "200 G of butter", ingredient: "butter", amount: amount(200, "g") },
        collected,
        "x"
      )._tag,
      "FromSource"
    )
  })

  it("reads a decimal comma as a point", () => {
    assert.strictEqual(
      checkEvidence(
        { source: "caption", quote: "1.5 кг борошна", ingredient: "Борошно", amount: amount(1.5, "kg") },
        collected,
        "x"
      )._tag,
      "FromSource"
    )
  })

  it("trusts spoons, and pieces written with no unit", () => {
    assert.strictEqual(
      checkEvidence(
        { source: "caption", quote: "12 ст. л. цукру", ingredient: "Цукор", amount: amount(12, "tbsp") },
        collected,
        "x"
      )._tag,
      "FromSource"
    )
    assert.strictEqual(
      checkEvidence(
        { source: "caption", quote: "2 буряки", ingredient: "Буряк", amount: amount(2, "piece") },
        collected,
        "x"
      )._tag,
      "FromSource"
    )
  })

  it.each([
    ["a different amount inside a larger number", "2 ст. л. цукру", "Цукор", 2, "tbsp"],
    ["the end of a decimal", "5 кг", "Борошно", 5, "kg"],
    ["a quote with no amount", "цукру", "Цукор", 12, "tbsp"],
    ["a single word", "і", "Цукор", 12, "tbsp"],
    ["an amount the quote does not state", "300 г капусти", "Капуста", 400, "g"],
    ["another unit than the quote's", "12 ст. л. цукру", "Цукор", 12, "g"],
    ["a unit written where a piece is claimed", "300 г капусти", "Капуста", 300, "piece"],
    ["a quote with two amounts", "Додайте 12 ст. л. цукру і 1,5 кг борошна", "Цукор", 1.5, "kg"],
    ["a quote that names another ingredient", "300 г капусти", "Буряк", 300, "g"]
  ] as const)("does not trust %s", (_case, quote, ingredient, quantity, unit) => {
    assert.strictEqual(
      checkEvidence({ source: "caption", quote, ingredient, amount: amount(quantity, unit) }, collected, "x")._tag,
      "Estimated"
    )
  })

  it("turns a quote the source never said into an estimate with its basis", () => {
    assert.deepStrictEqual(
      checkEvidence(
        { source: "caption", quote: "200 г борошна", ingredient: "Борошно", amount: amount(200, "g") },
        collected,
        "usual amount"
      ),
      { _tag: "Estimated", basis: "usual amount" }
    )
  })

  it("does not accept a quote found in a different source", () => {
    assert.strictEqual(
      checkEvidence(
        { source: "comment", quote: "2 буряки", ingredient: "Буряк", amount: amount(2, "piece") },
        collected,
        "x"
      )._tag,
      "Estimated"
    )
  })
})

describe("recipeMacros", () => {
  const content = Schema.decodeUnknownSync(RecipeContent)({
    title: "Salad",
    locale: "en",
    servings: 1,
    ingredients: [{ name: "Edible flowers", amount: null, confidence: null, grams: null, nutrition: null }],
    steps: []
  })

  it("uses a Member's override over the partial computed total", () => {
    assert.strictEqual(recipeMacros(content, Option.none(), referenceFoods)._tag, "Partial")
    const total = recipeMacros(content, Option.some({ kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 }), referenceFoods)
    assert.deepStrictEqual(total, {
      _tag: "Complete",
      totals: { kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 },
      approximate: false
    })
  })

  it("keeps the override when the Recipe is rolled up per serving", () => {
    const override = Option.some({ kcal: 120, proteinG: 3, fatG: 8, carbsG: 9 })
    const twoServings = Schema.decodeUnknownSync(RecipeContent)({
      ...Schema.encodeSync(RecipeContent)(content),
      servings: 2
    })
    assert.deepStrictEqual(servingMacros(twoServings, override, referenceFoods, PositiveQuantity.make(1)), {
      _tag: "Complete",
      totals: { kcal: 60, proteinG: 1.5, fatG: 4, carbsG: 4.5 },
      approximate: false
    })
  })
})
