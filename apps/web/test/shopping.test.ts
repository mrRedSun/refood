import { SilpoProductId } from "@refood/domain"
import { Schema } from "effect"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { ItemMatch } from "../src/api/planContract.ts"
import { parseAmount } from "../src/features/plan/ItemSheet.tsx"
import { cartLines, estimatedTotal, matchedItems, withPendingTicks } from "../src/features/plan/shopping.ts"
import { addWeeks, parseWeek, weekOf } from "../src/features/plan/week.ts"
import { planIds, shoppingList } from "./planFixtures.ts"

const matches = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
  {
    itemId: planIds.milk,
    candidates: [
      { productId: "farm", title: "Farm milk", price: 60, unit: "l", inStock: false },
      { productId: "plain", title: "Plain milk", price: 42.5, unit: "l", inStock: true }
    ],
    suggestion: { productId: "plain", quantity: 2, substituted: true }
  }
])

describe("matchedItems", () => {
  it("takes the suggestion as a substitute, and the Member's pick over it", () => {
    const { items } = shoppingList()
    const suggested = matchedItems(items, matches, new Map())
    expect(suggested[0]?.substituted).toBe(true)
    expect(estimatedTotal(suggested)).toBe(85)
    expect(cartLines(suggested)).toEqual([{ itemId: planIds.milk, productId: "plain", quantity: 2 }])
  })

  it("drops Silpo's count when the Member picks another product, whose pack may differ", () => {
    const { items } = shoppingList()
    const offered = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
      {
        itemId: planIds.milk,
        candidates: [
          { productId: "small", title: "Milk 200 ml", price: 20, unit: "pcs", inStock: true },
          { productId: "large", title: "Milk 1 l", price: 60, unit: "pcs", inStock: true }
        ],
        suggestion: { productId: "small", quantity: 5, substituted: false }
      }
    ])
    const picked = (productId: string) =>
      matchedItems(items, offered, new Map(items.map((item) => [item.id, SilpoProductId.make(productId)])))[0]?.quantity
    expect(picked("large")).toBe(1)
    expect(picked("small")).toBe(5)
    expect(matchedItems(items, offered, new Map())[0]?.quantity).toBe(5)
  })

  it("leaves out what is ticked as already at home", () => {
    const { items } = shoppingList()
    const ticked = withPendingTicks(items, new Map(items.map((item) => [item.id, true])))
    expect(matchedItems(ticked, matches, new Map())).toEqual([])
  })
})

describe("weeks and amounts", () => {
  it("starts a week on Monday and moves by whole weeks", () => {
    const week = weekOf(new Date(2026, 11, 31, 12))
    expect(week).toBe("2026-12-28")
    expect(addWeeks(week, 1)).toBe("2027-01-04")
    expect(Option.isNone(parseWeek("2026-12-31"))).toBe(true)
  })

  it("reads a decimal comma, and refuses words", () => {
    expect(Option.getOrNull(parseAmount("1,5", "kg"))).toEqual({ quantity: 1.5, unit: "kg" })
    expect(Option.getOrElse(parseAmount("", "g"), () => "invalid")).toBeNull()
    expect(Option.isNone(parseAmount("some", "g"))).toBe(true)
  })
})
