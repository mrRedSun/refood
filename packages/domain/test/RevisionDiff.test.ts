import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { diffRecipe, RecipeContent } from "../src/index.ts"

const decode = Schema.decodeUnknownSync(RecipeContent)
const line = (name: string, quantity: number) => ({
  name,
  amount: { quantity, unit: "g" },
  confidence: null,
  grams: null,
  nutrition: { kcal: 40, proteinG: 1, fatG: 0, carbsG: 9 }
})
const base = {
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [line("Буряк", 400), line("Капуста", 300), line("Кріп", 10)],
  steps: [{ text: "Зваріть бульйон.", timerSeconds: 5400 }]
}

describe("diffRecipe", () => {
  it("finds no change between equal contents decoded separately", () => {
    assert.deepStrictEqual(diffRecipe(decode(base), decode(base)), [])
  })

  it("names each kind of change", () => {
    const after = decode({
      ...base,
      title: "Борщ зелений",
      servings: 6,
      ingredients: [line("буряк", 400), line("Капуста", 350), line("Щавель", 200)],
      steps: [{ text: "Зваріть бульйон.", timerSeconds: 3600 }]
    })
    assert.deepStrictEqual(
      diffRecipe(decode(base), after).map((change) => change._tag),
      [
        "TitleChanged",
        "ServingsChanged",
        "IngredientChanged",
        "IngredientChanged",
        "IngredientRemoved",
        "IngredientAdded",
        "StepsChanged"
      ]
    )
  })
})
