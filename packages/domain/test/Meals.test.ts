import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { MealSlot, type PlannedRecipe, planShopping, RecipeContent, RecipeId, RecipeRevisionId } from "../src/index.ts"

const pasta = RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const firstRevision = RecipeRevisionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a02")

const ingredient = (name: string, quantity: number, unit: string) => ({
  name,
  amount: { quantity, unit },
  confidence: null,
  grams: null,
  nutrition: null
})

const content = Schema.decodeUnknownSync(RecipeContent)({
  title: "Pasta with sauce",
  locale: "en",
  servings: 2,
  ingredients: [
    ingredient("spaghetti", 200, "g"),
    ingredient("tomatoes", 400, "g"),
    ingredient("basil", 10, "g"),
    ingredient("parmesan", 30, "g")
  ],
  steps: []
})

const recipes = new Map<RecipeId, PlannedRecipe>([[pasta, { content, macroOverride: Option.none() }]])
const recipeOf = (id: RecipeId) => Option.fromNullishOr(recipes.get(id))
const revisionOf = (id: RecipeRevisionId) => (id === firstRevision ? Option.some(content) : Option.none())

const slot = (day: number, extra: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(MealSlot)({
    id: `0193f0a4-6c1e-7a3b-9f2d-${String(day).padStart(12, "0")}`,
    weeklyPlanId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a00",
    day,
    meal: "dinner",
    recipeId: pasta,
    servings: 4,
    version: 0,
    ...extra
  })

const prepped = (
  uses: readonly (readonly { ingredient: number; amount?: { quantity: number; unit: string } }[])[]
) => ({
  state: {
    _tag: "Prepped",
    revisionId: firstRevision,
    origin: "chef",
    steps: uses.map((stepUses) => ({ text: "Finish it", timerSeconds: null, uses: stepUses }))
  }
})

const bought = (slots: readonly MealSlot[]) =>
  planShopping(slots, recipeOf, revisionOf).items.map(({ name, amount }) => [
    name,
    Option.getOrNull(Option.map(amount, (value): unknown => value.quantity))
  ])

describe("a MealSlot's progress", () => {
  it("is uncooked, not eaten and holds nothing when a stored slot does not say", () => {
    const stored = slot(0)
    assert.strictEqual(stored.state._tag, "Uncooked")
    assert.isFalse(stored.eaten)
    assert.deepStrictEqual(stored.reserved, [])
  })
})

describe("shopping for a plan", () => {
  it("leaves out a cooked meal and an eaten one", () => {
    const cooked = slot(0, { state: { _tag: "Cooked", reheat: null, origin: "member" } })
    const eaten = slot(1, { eaten: true })
    assert.deepStrictEqual(bought([cooked, eaten]), [])
  })

  it("asks only for what the finishing steps use, at the meal's servings", () => {
    // Stated for the Recipe's 2 servings, and the meal cooks 4.
    const meal = slot(0, prepped([[{ ingredient: 0 }], [{ ingredient: 3, amount: { quantity: 5, unit: "g" } }]]))
    assert.deepStrictEqual(bought([meal]), [
      ["spaghetti", 400],
      ["parmesan", 10]
    ])
  })

  it("adds up the amounts of one ingredient used in two steps", () => {
    const meal = slot(
      0,
      prepped([
        [{ ingredient: 2, amount: { quantity: 2, unit: "g" } }],
        [{ ingredient: 2, amount: { quantity: 3, unit: "g" } }]
      ])
    )
    assert.deepStrictEqual(bought([meal]), [["basil", 10]])
  })

  it("asks for the whole line once when a use of it states no amount", () => {
    const meal = slot(0, prepped([[{ ingredient: 2, amount: { quantity: 2, unit: "g" } }], [{ ingredient: 2 }]]))
    assert.deepStrictEqual(bought([meal]), [["basil", 20]])
  })

  it("names a prepped meal whose revision cannot be read", () => {
    const meal = slot(0, prepped([[{ ingredient: 0 }]]))
    const planned = planShopping([meal], recipeOf, () => Option.none())
    assert.deepStrictEqual(planned.items, [])
    assert.deepStrictEqual(planned.missingRecipes, [meal])
  })
})
