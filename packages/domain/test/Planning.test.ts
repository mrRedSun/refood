import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  batchPrepTray,
  MealSlot,
  planMacros,
  type PlannedRecipe,
  planShopping,
  RecipeContent,
  RecipeId,
  referenceFoods
} from "../src/index.ts"

const ids = {
  plan: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a00",
  borshch: RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01"),
  syrnyky: RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a02"),
  gone: RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a03")
}

const content = (title: string, servings: number, ingredients: readonly (readonly [string, number, number])[]) =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "uk",
    servings,
    ingredients: ingredients.map(([name, grams, kcal]) => ({
      name,
      amount: { quantity: grams, unit: "g" },
      confidence: null,
      grams: null,
      nutrition: { kcal, proteinG: 1, fatG: 1, carbsG: 1 }
    })),
    steps: []
  })

const recipes = new Map<RecipeId, PlannedRecipe>([
  [
    ids.borshch,
    {
      content: content("Борщ", 4, [
        ["Буряк", 400, 40],
        ["Капуста", 300, 25]
      ]),
      macroOverride: Option.none()
    }
  ],
  [
    ids.syrnyky,
    {
      content: content("Сирники", 2, [["Сир", 400, 160]]),
      macroOverride: Option.some({ kcal: 1000, proteinG: 60, fatG: 40, carbsG: 80 })
    }
  ]
])
const recipeOf = (id: RecipeId) => Option.fromNullishOr(recipes.get(id))

let counter = 0
const slot = (day: number, meal: string, recipeId: RecipeId | null, servings: number) => {
  counter += 1
  return Schema.decodeUnknownSync(MealSlot)({
    id: `0193f0a4-6c1e-7a3b-9f2d-${counter.toString().padStart(12, "0")}`,
    weeklyPlanId: ids.plan,
    day,
    meal,
    recipeId,
    servings,
    version: 0
  })
}

const week = [
  slot(2, "dinner", ids.borshch, 4),
  slot(0, "dinner", ids.borshch, 2),
  slot(1, "breakfast", ids.syrnyky, 2),
  slot(1, "lunch", null, 2),
  slot(3, "dinner", ids.gone, 2)
]

describe("planShopping", () => {
  it("scales each Recipe to its slot and adds up the lines, naming slots whose Recipe is gone", () => {
    const { items, missingRecipes } = planShopping(week, recipeOf)
    assert.deepStrictEqual(
      items.map((item) => [item.name, Option.map(item.amount, (amount) => amount.quantity)]),
      [
        ["Буряк", Option.some(600)],
        ["Капуста", Option.some(450)],
        ["Сир", Option.some(400)]
      ]
    )
    assert.deepStrictEqual(
      missingRecipes.map((missing) => missing.day),
      [3]
    )
  })
})

describe("planMacros", () => {
  it("rolls slots into days and the week, uses an override, and marks a missing Recipe", () => {
    const macros = planMacros(week, recipeOf, referenceFoods)
    // Day 0: half of Борщ (400 g at 40 kcal + 300 g at 25 kcal = 235 kcal for 4 servings).
    assert.approximately(macros.days[0]?.totals.kcal ?? 0, 235 / 2, 1e-9)
    assert.strictEqual(macros.days[0]?._tag, "Complete")
    // Day 1: two servings of Сирники use the override, which is for the whole Recipe.
    assert.approximately(macros.days[1]?.totals.kcal ?? 0, 1000, 1e-9)
    assert.strictEqual(macros.days[3]?._tag, "Partial")
    assert.strictEqual(macros.days[5]?._tag, "Complete")
    assert.approximately(macros.week.totals.kcal, 235 / 2 + 1000 + 235, 1e-9)
    assert.strictEqual(macros.week._tag, "Partial")
  })
})

describe("batchPrepTray", () => {
  it("lists Recipes used in more than one slot, in week order, with the servings to cook", () => {
    const tray = batchPrepTray(week)
    assert.deepStrictEqual(
      tray.map((batch) => [batch.recipeId, batch.servings, batch.slots.map((s) => s.day)]),
      [[ids.borshch, 6, [0, 2]]]
    )
  })

  it.prop(
    "cooks exactly the servings of the slots it groups",
    [Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })))],
    ([servings]) => {
      const slots = servings.map((count, index) => slot(index % 7, "dinner", ids.borshch, count))
      const tray = batchPrepTray(slots)
      const total = servings.reduce((sum, count) => sum + count, 0)
      return slots.length < 2 ? tray.length === 0 : tray.length === 1 && tray[0]?.servings === total
    }
  )
})
