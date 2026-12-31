import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { aggregateShoppingList, Ingredient, type ShoppingListItem } from "../src/index.ts"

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

  it("keeps a mass and a volume of one ingredient apart, since adding them needs a density", () => {
    const items = aggregateShoppingList([
      line("Butter", { quantity: 200, unit: "g" }),
      line("Butter", { quantity: 2, unit: "tbsp" })
    ])
    assert.deepStrictEqual(
      items.map((item) => plain(item.amount)),
      [
        { quantity: 200, unit: "g" },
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
