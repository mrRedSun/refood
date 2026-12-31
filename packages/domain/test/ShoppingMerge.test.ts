import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { mergeShoppingList, ShoppingListItem, ShoppingListItemId, ShoppingNeed } from "../src/index.ts"

const id = (index: number) => ShoppingListItemId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`)
const item = Schema.decodeUnknownSync(ShoppingListItem)
const need = Schema.decodeUnknownSync(ShoppingNeed)
const grams = (quantity: number) => ({ quantity, unit: "g" })

describe("mergeShoppingList", () => {
  const current = [
    item({ id: id(1), name: "Буряк", amount: grams(400), checked: true, source: "plan" }),
    item({ id: id(2), name: "Морква", amount: grams(100), checked: false, source: "member" }),
    item({ id: id(3), name: "Кріп", amount: null, checked: false, source: "plan" })
  ]

  it("keeps ids, Members' lines and ticks, and drops plan lines no longer needed", () => {
    const merged = mergeShoppingList(
      current,
      [need({ name: "буряк", amount: grams(300) }), need({ name: "Морква", amount: grams(900) })],
      [id(8), id(9)]
    )
    assert.deepStrictEqual(
      merged.map((line) => [line.id, line.checked, line.source]),
      [
        [id(1), true, "plan"],
        [id(2), false, "member"]
      ]
    )
  })

  it("unticks a line when more of it is needed, and gives a new line a fresh id", () => {
    const merged = mergeShoppingList(
      current,
      [need({ name: "Буряк", amount: grams(500) }), need({ name: "Сіль", amount: null })],
      [id(8), id(9)]
    )
    assert.deepStrictEqual(
      merged.map((line) => [line.id, line.checked, Option.map(line.amount, ({ quantity }) => quantity)]),
      [
        [id(1), false, Option.some(500)],
        [id(8), false, Option.none()],
        [id(2), false, Option.some(100)]
      ]
    )
  })
})
