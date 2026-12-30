import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { checkEvidence, recipeMacros, RecipeContent } from "../src/index.ts"

const collected = {
  caption: ["Борщ на 6 порцій: 2 буряки, 300 г капусти"],
  transcript: ["add two  hundred grams of flour"]
}

describe("checkEvidence", () => {
  it("trusts a quote that appears in the collected text, in any case or spacing", () => {
    assert.deepStrictEqual(checkEvidence({ source: "caption", quote: "300 Г  капусти" }, collected, "x"), {
      _tag: "FromSource",
      source: "caption",
      quote: "300 Г  капусти"
    })
    assert.strictEqual(
      checkEvidence({ source: "transcript", quote: "Two hundred grams of flour" }, collected, "x")._tag,
      "FromSource"
    )
  })

  it("turns a quote the source never said into an estimate", () => {
    assert.deepStrictEqual(checkEvidence({ source: "caption", quote: "200 г борошна" }, collected, "usual amount"), {
      _tag: "Estimated",
      basis: "usual amount"
    })
  })

  it("does not accept a quote found in a different source", () => {
    assert.strictEqual(checkEvidence({ source: "comment", quote: "2 буряки" }, collected, "x")._tag, "Estimated")
  })

  it("does not accept an empty quote", () => {
    assert.strictEqual(checkEvidence({ source: "caption", quote: "  " }, collected, "x")._tag, "Estimated")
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
})
