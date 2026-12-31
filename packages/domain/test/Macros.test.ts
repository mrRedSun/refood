import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  combine,
  ingredientGrams,
  MacroTotal,
  type NutritionTotals,
  PositiveQuantity,
  recipeTotal,
  RecipeContent,
  servingTotal
} from "../src/index.ts"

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
    close(servingTotal(oats, PositiveQuantity.make(2)).totals.kcal, 380 + 154)
  })
})

describe("combine", () => {
  it("rolls servings up into a day and keeps every missing ingredient", () => {
    const day = combine([servingTotal(oats), servingTotal(oats, PositiveQuantity.make(1.5))])
    close(day.totals.kcal, ((380 + 154) / 2) * 2.5)
    assert.deepStrictEqual(day._tag === "Partial" ? day.missing : [], ["Milk", "Cinnamon", "Milk", "Cinnamon"])
  })

  it("is complete when nothing is missing", () => {
    assert.strictEqual(combine([])._tag, "Complete")
  })
})

const near = (left: number, right: number): boolean =>
  Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right))
const sameTotals = (left: NutritionTotals, right: NutritionTotals): boolean =>
  near(left.kcal, right.kcal) &&
  near(left.proteinG, right.proteinG) &&
  near(left.fatG, right.fatG) &&
  near(left.carbsG, right.carbsG)
const missing = (total: MacroTotal): readonly string[] => (total._tag === "Partial" ? total.missing : [])

// Totals as large as a week of meals can reach, so that sums stay finite.
const Bounded = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e7 }))
const SomeTotal = Schema.Struct({
  kcal: Bounded,
  proteinG: Bounded,
  fatG: Bounded,
  carbsG: Bounded,
  missing: Schema.Array(Schema.String)
})
const toTotal = ({ missing: names, ...totals }: typeof SomeTotal.Type): MacroTotal => {
  const [first, ...rest] = names
  return first === undefined
    ? MacroTotal.cases.Complete.make({ totals })
    : MacroTotal.cases.Partial.make({ totals, missing: [first, ...rest] })
}

describe("rollup properties", () => {
  it.prop("combine is commutative and associative on the totals", [SomeTotal, SomeTotal, SomeTotal], (parts) => {
    const [a, b, c] = parts.map(toTotal)
    if (a === undefined || b === undefined || c === undefined) {
      return false
    }
    const ab = combine([a, b])
    return (
      sameTotals(ab.totals, combine([b, a]).totals) &&
      sameTotals(combine([ab, c]).totals, combine([a, combine([b, c])]).totals) &&
      missing(combine([ab, c])).length === missing(a).length + missing(b).length + missing(c).length
    )
  })

  it.prop("all of a Recipe's servings add up to the Recipe's total", [RecipeContent], ([content]) => {
    const whole = recipeTotal(content)
    const servings = servingTotal(content, PositiveQuantity.make(content.servings))
    return whole._tag === servings._tag && sameTotals(whole.totals, servings.totals)
  })

  it.prop(
    "an ingredient without nutrition makes the total partial and leaves the sums alone",
    [RecipeContent],
    ([content]) => {
      const before = recipeTotal(content)
      const after = recipeTotal({
        ...content,
        ingredients: [
          ...content.ingredients,
          {
            name: "Сіль",
            amount: Option.none(),
            confidence: Option.none(),
            grams: Option.none(),
            nutrition: Option.none()
          }
        ]
      })
      return after._tag === "Partial" && sameTotals(before.totals, after.totals) && missing(after).at(-1) === "Сіль"
    }
  )
})
