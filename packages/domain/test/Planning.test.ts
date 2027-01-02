import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  batchPrepTray,
  Eaters,
  eaterCount,
  everyone,
  followingServings,
  givenToTheRest,
  keptBy,
  MealSlot,
  MemberId,
  sameEaters,
  slotsEatenBy,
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
    const { items, missingRecipes } = planShopping(week, recipeOf, () => Option.none())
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
  // One serving of Борщ is a quarter of 235 kcal. Сирники's override, 1000 kcal, is for two servings.
  const borshch = 235 / 4
  const syrnyky = 500

  it("counts what one person eats: one serving of each dish, whatever the slot serves", () => {
    const macros = planMacros(week, recipeOf, referenceFoods)
    assert.deepStrictEqual(
      week.map((planned) => macros.slots.get(planned.id)?.totals.kcal),
      [borshch, borshch, syrnyky, undefined, 0]
    )
    assert.approximately(macros.days[0]?.totals.kcal ?? 0, borshch, 1e-9)
    assert.strictEqual(macros.days[0]?._tag, "Complete")
    assert.approximately(macros.days[1]?.totals.kcal ?? 0, syrnyky, 1e-9)
    assert.strictEqual(macros.days[3]?._tag, "Partial")
    assert.strictEqual(macros.days[5]?._tag, "Complete")
  })

  it("gives the week as an average day, over the days that have a dish", () => {
    const macros = planMacros(week, recipeOf, referenceFoods)
    // Days 0 to 3. The missing Recipe's day counts for nothing and marks the figure as a lower bound.
    assert.approximately(macros.dailyAverage.totals.kcal, (borshch + syrnyky + borshch) / 4, 1e-9)
    assert.strictEqual(macros.dailyAverage._tag, "Partial")
    const empty = planMacros([slot(1, "lunch", null, 2)], recipeOf, referenceFoods)
    assert.deepStrictEqual([empty.dailyAverage._tag, empty.dailyAverage.totals.kcal], ["Complete", 0])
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

describe("Eaters", () => {
  const roman = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b01")
  const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b02")
  const taras = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b03")
  const only = (...memberIds: readonly MemberId[]) => Eaters.cases.Members.make({ memberIds })
  const forSome = (planned: MealSlot, eaters: Eaters): MealSlot => ({ ...planned, eatenBy: eaters })

  it("reads a slot stored without Eaters as for everyone", () => {
    assert.deepStrictEqual(slot(0, "dinner", null, 2).eatenBy, everyone)
  })

  it("gives each Member the dishes for everyone and their own, and counts only those", () => {
    const shared = slot(1, "breakfast", ids.borshch, 2)
    const eggs = forSome(slot(1, "breakfast", ids.syrnyky, 1), only(roman))
    const plan = [shared, eggs]
    assert.deepStrictEqual(
      slotsEatenBy(plan, roman).map((planned) => planned.id),
      [shared.id, eggs.id]
    )
    assert.deepStrictEqual(
      slotsEatenBy(plan, olena).map((planned) => planned.id),
      [shared.id]
    )
    const olenas = planMacros(slotsEatenBy(plan, olena), recipeOf, referenceFoods)
    assert.approximately(olenas.days[1]?.totals.kcal ?? 0, 235 / 4, 1e-9)
    const romans = planMacros(slotsEatenBy(plan, roman), recipeOf, referenceFoods)
    assert.approximately(romans.days[1]?.totals.kcal ?? 0, 235 / 4 + 500, 1e-9)
    // The shopping list still has every dish.
    assert.deepStrictEqual(
      planShopping(plan, recipeOf, () => Option.none()).items.map((item) => item.name),
      ["Буряк", "Капуста", "Сир"]
    )
  })

  it("lets servings follow the number of people until somebody set them by hand", () => {
    assert.strictEqual(eaterCount(everyone, 3), 3)
    assert.strictEqual(followingServings(3, everyone, only(roman), 3), 1)
    assert.strictEqual(followingServings(2, only(roman, olena), everyone, 3), 3)
    assert.strictEqual(followingServings(6, everyone, only(roman), 3), 6)
  })

  it("gives a shared dish to everyone else when some Members have theirs instead", () => {
    const household = [roman, olena, taras]
    assert.deepStrictEqual(keptBy(only(roman), household), Option.some(only(olena, taras)))
    assert.deepStrictEqual(keptBy(only(roman, olena, taras), household), Option.none())
    assert.deepStrictEqual(keptBy(everyone, household), Option.none())
  })

  it("gives the meal's dish for everyone to the rest when some Members have theirs instead", () => {
    const household = [roman, olena, taras]
    const shared = slot(1, "dinner", ids.borshch, 3)
    const manual = slot(1, "dinner", ids.gone, 6)
    const otherMeal = slot(1, "lunch", ids.borshch, 3)
    const otherDay = slot(2, "dinner", ids.borshch, 3)
    const romans = forSome(slot(1, "dinner", ids.syrnyky, 1), only(roman))
    const week = [shared, manual, otherMeal, otherDay, romans]

    const given = givenToTheRest(romans, week, household, "instead")
    assert.deepStrictEqual(
      given.map(({ id, eatenBy, servings }) => ({ id, eatenBy, servings })),
      [
        { id: shared.id, eatenBy: only(olena, taras), servings: 2 },
        // Servings set by hand stay as they are.
        { id: manual.id, eatenBy: only(olena, taras), servings: 6 }
      ]
    )
    assert.strictEqual(given[0]?.version, shared.version)
    assert.deepStrictEqual(givenToTheRest(romans, week, household, "alongside"), [])
    assert.deepStrictEqual(givenToTheRest(forSome(romans, only(roman, olena, taras)), week, household, "instead"), [])
    assert.deepStrictEqual(givenToTheRest(shared, week, household, "instead"), [])
  })

  it("compares Eaters as people, in any order", () => {
    assert.isTrue(sameEaters(only(roman, olena), only(olena, roman)))
    assert.isFalse(sameEaters(only(roman), only(roman, olena)))
    assert.isFalse(sameEaters(everyone, only(roman, olena, taras)))
    assert.isTrue(sameEaters(everyone, everyone))
  })
})
