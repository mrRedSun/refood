import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  applyRecipeText,
  matchesShape,
  RecipeContent,
  recipeText,
  TranslatableFields,
  textFields
} from "../src/index.ts"

const syrnyky = Schema.decodeUnknownSync(RecipeContent)({
  title: "Сирники",
  locale: "uk",
  servings: 2,
  ingredients: [
    { name: "Кисломолочний сир", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null },
    { name: "Борошно", amount: { quantity: 3, unit: "tbsp" }, confidence: null, grams: 30, nutrition: null }
  ],
  steps: [
    { text: "Змішати сир з борошном.", timerSeconds: null },
    { text: "Обсмажити на малому вогні.", timerSeconds: 240 }
  ]
})

describe("translation text", () => {
  it("takes only the text of the fields asked for", () => {
    assert.deepStrictEqual(recipeText(syrnyky, ["title"]), { title: "Сирники" })
    assert.deepStrictEqual(recipeText(syrnyky, ["ingredients", "steps"]), {
      ingredients: ["Кисломолочний сир", "Борошно"],
      steps: ["Змішати сир з борошном.", "Обсмажити на малому вогні."]
    })
    assert.deepStrictEqual(textFields(recipeText(syrnyky, ["steps", "title"])), ["title", "steps"])
  })

  it("puts translated text in place and keeps amounts, timers and the canonical locale", () => {
    const translated = applyRecipeText(syrnyky, {
      title: "Syrnyky",
      ingredients: ["Curd cheese", "Flour"],
      steps: ["Mix the curd cheese with the flour.", "Fry over low heat."]
    })
    assert.isTrue(Option.isSome(translated))
    const content = Option.getOrThrow(translated)
    assert.strictEqual(content.title, "Syrnyky")
    assert.strictEqual(content.locale, "uk")
    assert.deepStrictEqual(
      content.ingredients.map((ingredient) => [ingredient.name, ingredient.amount, ingredient.grams]),
      syrnyky.ingredients.map((ingredient, index) => [
        ["Curd cheese", "Flour"][index],
        ingredient.amount,
        ingredient.grams
      ])
    )
    assert.deepStrictEqual(
      content.steps.map((step) => step.timerSeconds),
      syrnyky.steps.map((step) => step.timerSeconds)
    )
  })

  it("leaves fields without a translation canonical", () => {
    const content = Option.getOrThrow(applyRecipeText(syrnyky, { title: "Syrnyky" }))
    assert.strictEqual(content.title, "Syrnyky")
    assert.deepStrictEqual(content.steps, syrnyky.steps)
  })

  it("refuses text that does not line up with the content", () => {
    assert.isTrue(Option.isNone(applyRecipeText(syrnyky, { steps: ["Mix everything and fry."] })))
    const source = recipeText(syrnyky, ["title", "steps"])
    assert.isTrue(matchesShape(source, { title: "Syrnyky", steps: ["Mix.", "Fry."] }))
    assert.isFalse(matchesShape(source, { title: "Syrnyky", steps: ["Mix and fry."] }))
    assert.isFalse(matchesShape(source, { steps: ["Mix.", "Fry."] }))
    assert.isFalse(matchesShape(source, { title: "Syrnyky", steps: ["Mix.", "Fry."], ingredients: [] }))
  })

  it("reads a field list from a query string", () => {
    const decode = Schema.decodeUnknownResult(TranslatableFields)
    assert.deepStrictEqual(Result.getOrThrow(decode("title,steps")), ["title", "steps"])
    assert.isTrue(Result.isFailure(decode("title,amounts")))
    assert.isTrue(Result.isFailure(decode("")))
  })
})
