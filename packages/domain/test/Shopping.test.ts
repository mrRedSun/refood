import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  aggregateShoppingList,
  Amount,
  dimensionOf,
  Ingredient,
  ingredientKey,
  inKitchenUnits,
  type ShoppingListItem,
  toBase
} from "../src/index.ts"

const plain = (amount: ShoppingListItem["amount"]) =>
  Option.getOrUndefined(Option.map(amount, (value) => ({ quantity: Number(value.quantity), unit: value.unit })))

const line = (name: string, amount: { quantity: number; unit: string } | null) =>
  Schema.decodeUnknownSync(Ingredient)({ name, amount, confidence: null, grams: null, nutrition: null })

describe("aggregateShoppingList", () => {
  it("adds amounts of the same ingredient in its base unit", () => {
    const items = aggregateShoppingList([
      line("Цибуля", { quantity: 2, unit: "piece" }),
      line("Вершкове масло", { quantity: 0.2, unit: "kg" }),
      line("цибуля", { quantity: 1, unit: "piece" }),
      line("вершкове  масло", { quantity: 50, unit: "g" })
    ])
    assert.deepStrictEqual(
      items.map((item) => [item.name, plain(item.amount)]),
      [
        ["Цибуля", { quantity: 3, unit: "piece" }],
        ["Вершкове масло", { quantity: 250, unit: "g" }]
      ]
    )
  })

  it("adds a spoon of a solid to its grams, by its density", () => {
    const items = aggregateShoppingList([
      line("Butter", { quantity: 200, unit: "g" }),
      line("Butter", { quantity: 2, unit: "tbsp" })
    ])
    assert.deepStrictEqual(
      items.map((item) => plain(item.amount)),
      [{ quantity: 229, unit: "g" }]
    )
  })

  it("keeps a count and a volume of one ingredient apart", () => {
    const items = aggregateShoppingList([
      line("Lemon", { quantity: 2, unit: "piece" }),
      line("Lemon", { quantity: 30, unit: "ml" })
    ])
    assert.deepStrictEqual(
      items.map((item) => plain(item.amount)),
      [
        { quantity: 2, unit: "piece" },
        { quantity: 30, unit: "ml" }
      ]
    )
  })

  it("merges names written in different Unicode forms", () => {
    const items = aggregateShoppingList([
      line("Йогурт", { quantity: 200, unit: "g" }),
      line("И\u0306огурт", { quantity: 100, unit: "g" })
    ])
    assert.deepStrictEqual(
      items.map((item) => plain(item.amount)),
      [{ quantity: 300, unit: "g" }]
    )
  })

  it("lists an ingredient without an amount once", () => {
    const items = aggregateShoppingList([line("Salt", null), line("salt", null)])
    assert.strictEqual(items.length, 1)
    assert.isTrue(items[0] !== undefined && Option.isNone(items[0].amount))
  })
})

describe("aggregateShoppingList properties", () => {
  const Line = Schema.Struct({
    name: Schema.Literals(["Цукор", "цукор", "Сіль", " Борошно ", "И\u0306огурт", "Йогурт"]),
    amount: Schema.OptionFromNullOr(Amount)
  })
  const near = (left: number, right: number): boolean =>
    Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right))

  it.prop("gives each name and dimension the sum of its lines in the base unit", [Schema.Array(Line)], ([lines]) => {
    const ingredients = lines.map((entry) =>
      Ingredient.make({
        name: entry.name.trim(),
        amount: entry.amount,
        confidence: Option.none(),
        grams: Option.none(),
        nutrition: Option.none()
      })
    )
    const expected = new Map<string, number>()
    for (const ingredient of ingredients.map(inKitchenUnits)) {
      const dimension = Option.match(ingredient.amount, { onNone: () => "none", onSome: (a) => dimensionOf(a.unit) })
      const key = `${ingredientKey(ingredient.name)}|${dimension}`
      const quantity = Option.match(ingredient.amount, { onNone: () => 0, onSome: (a) => toBase(a).quantity })
      expected.set(key, (expected.get(key) ?? 0) + quantity)
    }
    const items = aggregateShoppingList(ingredients)
    return (
      items.length === expected.size &&
      items.every((item) => {
        const dimension = Option.match(item.amount, { onNone: () => "none", onSome: (a) => dimensionOf(a.unit) })
        const total = expected.get(`${ingredientKey(item.name)}|${dimension}`)
        return (
          total !== undefined && near(Option.match(item.amount, { onNone: () => 0, onSome: (a) => a.quantity }), total)
        )
      })
    )
  })
})
