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

  it("pairs lines that share a name in order and reports the extra ones", () => {
    const one = decode({ ...base, ingredients: [line("Цукор", 100)] })
    const two = decode({ ...base, ingredients: [line("Цукор", 100), line("Цукор", 20)] })
    assert.deepStrictEqual(
      diffRecipe(one, two).map((change) => change._tag),
      ["IngredientAdded"]
    )
    const removed = diffRecipe(two, decode({ ...base, ingredients: [line("Цукор", 100)] }))
    assert.deepStrictEqual(
      removed.map((change) => change._tag),
      ["IngredientRemoved"]
    )
    const [change] = removed
    assert.isTrue(change?._tag === "IngredientRemoved" && change.ingredient.amount._tag === "Some")
  })

  it("reports the line that went when the first of two same-named lines is removed", () => {
    const two = decode({ ...base, ingredients: [line("Цукор", 100), line("Цукор", 20)] })
    const changes = diffRecipe(two, decode({ ...base, ingredients: [line("Цукор", 20)] }))
    assert.deepStrictEqual(
      changes.map((change) => change._tag),
      ["IngredientRemoved"]
    )
    const [change] = changes
    assert.isTrue(
      change?._tag === "IngredientRemoved" &&
        change.ingredient.amount._tag === "Some" &&
        change.ingredient.amount.value.quantity === 100
    )
  })

  it.prop(
    "removing one line gives exactly that line removed and nothing else",
    [Schema.Array(Schema.Literals([50, 100, 150])).check(Schema.isMinLength(1), Schema.isMaxLength(4)), Schema.Int],
    ([quantities, pick]) => {
      const content = decode({ ...base, ingredients: quantities.map((quantity) => line("Цукор", quantity)) })
      const index = Math.abs(pick) % quantities.length
      const without = decode({
        ...base,
        ingredients: quantities.filter((_, at) => at !== index).map((quantity) => line("Цукор", quantity))
      })
      const changes = diffRecipe(content, without)
      const [change] = changes
      return (
        changes.length === 1 &&
        change?._tag === "IngredientRemoved" &&
        change.ingredient.amount._tag === "Some" &&
        change.ingredient.amount.value.quantity === quantities[index]
      )
    }
  )

  it("does not report a change of locale, since a translation is not a revision", () => {
    assert.deepStrictEqual(diffRecipe(decode(base), decode({ ...base, locale: "en" })), [])
  })

  it.prop(
    "finds nothing between a content and itself",
    [RecipeContent],
    ([content]) => diffRecipe(content, content).length === 0
  )

  it.prop(
    "accounts for every ingredient line exactly once",
    [
      Schema.Array(Schema.Literals(["Цукор", "цукор", "Сіль", "Борошно"])),
      Schema.Array(Schema.Literals(["Цукор", "Сіль", "Яйце"]))
    ],
    ([beforeNames, afterNames]) => {
      const before = decode({ ...base, ingredients: beforeNames.map((name, index) => line(name, index + 1)) })
      const after = decode({ ...base, ingredients: afterNames.map((name, index) => line(name, index + 1000)) })
      const changes = diffRecipe(before, after)
      const count = (tag: string): number => changes.filter((change) => change._tag === tag).length
      const fromBefore = count("IngredientRemoved") + count("IngredientChanged")
      const fromAfter = count("IngredientAdded") + count("IngredientChanged")
      return fromBefore === beforeNames.length && fromAfter === afterNames.length
    }
  )
})
