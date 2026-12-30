import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { combine, ingredientGrams, recipeTotal, RecipeContent, servingTotal } from "../src/index.ts"

const ingredient = (
  name: string,
  amount: { quantity: number; unit: string } | null,
  grams: number | null,
  nutrition: { kcal: number; proteinG: number; fatG: number; carbsG: number } | null
) => ({ name, amount, confidence: null, grams, nutrition })

const oats = Schema.decodeUnknownSync(RecipeContent)({
  title: "Overnight oats",
  locale: "en",
  servings: 2,
  ingredients: [
    ingredient("Oats", { quantity: 0.1, unit: "kg" }, null, { kcal: 380, proteinG: 13, fatG: 7, carbsG: 60 }),
    ingredient("Egg", { quantity: 2, unit: "piece" }, 110, { kcal: 140, proteinG: 12, fatG: 10, carbsG: 1 }),
    ingredient("Milk", { quantity: 200, unit: "ml" }, null, { kcal: 60, proteinG: 3, fatG: 3, carbsG: 5 }),
    ingredient("Cinnamon", null, null, null)
  ],
  steps: []
})

const close = (actual: number, expected: number): void => {
  assert.approximately(actual, expected, 1e-9)
}

describe("ingredientGrams", () => {
  it("uses a mass amount, then the stored weight, and never guesses a density", () => {
    const [oatsLine, egg, milk] = oats.ingredients
    assert.deepStrictEqual(oatsLine && ingredientGrams(oatsLine), Option.some(100))
    assert.deepStrictEqual(egg && ingredientGrams(egg), Option.some(110))
    assert.isTrue(milk !== undefined && Option.isNone(ingredientGrams(milk)))
  })
})

describe("recipeTotal", () => {
  it("adds the ingredients it can count and names the ones it cannot", () => {
    const total = recipeTotal(oats)
    close(total.totals.kcal, 380 + 154)
    close(total.totals.proteinG, 13 + 13.2)
    close(total.totals.fatG, 7 + 11)
    close(total.totals.carbsG, 60 + 1.1)
    assert.strictEqual(total._tag, "Partial")
    assert.deepStrictEqual(total._tag === "Partial" ? total.missing : [], ["Milk", "Cinnamon"])
  })

  it("divides by the Recipe's servings for one serving", () => {
    const serving = servingTotal(oats)
    close(serving.totals.kcal, (380 + 154) / 2)
    close(servingTotal(oats, 2).totals.kcal, 380 + 154)
  })
})

describe("combine", () => {
  it("rolls servings up into a day and keeps every missing ingredient", () => {
    const day = combine([servingTotal(oats), servingTotal(oats, 1.5)])
    close(day.totals.kcal, ((380 + 154) / 2) * 2.5)
    assert.deepStrictEqual(day._tag === "Partial" ? day.missing : [], ["Milk", "Cinnamon", "Milk", "Cinnamon"])
  })

  it("is complete when nothing is missing", () => {
    assert.strictEqual(combine([])._tag, "Complete")
  })
})
