import {
  ItemMatch,
  PositiveQuantity,
  ShoppingListItem,
  ShoppingListItemId,
  SilpoCartRefused,
  SilpoProductId
} from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { parseAmount } from "../src/features/plan/ItemSheet.tsx"
import {
  cartLines,
  estimatedTotal,
  lineHint,
  type Matched,
  matchedItems,
  silpoProblem,
  stillFitting,
  withPendingTicks
} from "../src/features/plan/model/shopping.ts"
import { addWeeks, parseWeek, weekOf } from "../src/features/plan/model/week.ts"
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

const quantityOf = (entry: Matched | undefined) =>
  entry?.choice._tag === "Counted" ? entry.choice.quantity : undefined

describe("matchedItems", () => {
  it("takes the suggestion as a substitute, and the Member's pick over it", () => {
    const { items } = shoppingList()
    const suggested = matchedItems(items, matches, new Map())
    expect(suggested[0]?.substituted).toBe(true)
    expect(estimatedTotal(suggested)).toEqual({ uah: 85, unpriced: 0 })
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
      quantityOf(
        matchedItems(items, offered, new Map(items.map((item) => [item.id, SilpoProductId.make(productId)])))[0]
      )
    expect(picked("large")).toBe(1)
    expect(picked("small")).toBe(5)
    expect(quantityOf(matchedItems(items, offered, new Map())[0])).toBe(5)
  })

  it.each([
    { frying: 600, sauce: 15, bottles: 2 },
    { frying: 500, sauce: 15, bottles: 1 },
    { frying: 100, sauce: 100, bottles: 1 },
    { frying: 200, sauce: 15, bottles: 1 }
  ])("buys $bottles bottle(s) of 0,5 l for $frying ml and $sauce ml on two lines", ({ frying, sauce, bottles }) => {
    const [milk] = shoppingList().items
    if (milk === undefined) throw new Error("no line")
    const line = (id: string, name: string, quantity: number) => ({
      ...milk,
      id: ShoppingListItemId.make(id),
      name,
      amount: Option.some({ quantity: PositiveQuantity.make(quantity), unit: "ml" as const })
    })
    const items = [line(planIds.milk, "Oil, for frying", frying), line(planIds.slot, "Oil, for the sauce", sauce)]
    const oil = Schema.decodeUnknownSync(Schema.Array(ItemMatch))(
      items.map(({ id }) => ({
        itemId: id,
        candidates: [
          { productId: "oil", title: "Олія 0,5л", price: 50, unit: "0,5л", displayRatio: "0,5л", inStock: true }
        ],
        // Each line's own suggestion is one bottle: the two are not added up.
        suggestion: { productId: "oil", quantity: 1, substituted: false }
      }))
    )
    const matched = matchedItems(items, oil, new Map())
    expect(matched.map((entry) => entry.choice._tag)).toEqual(["Counted", "CountedWith"])
    // The api adds up the lines it is sent, so one product is sent once.
    expect(cartLines(matched)).toEqual([{ itemId: planIds.milk, productId: "oil", quantity: bottles }])
    expect(estimatedTotal(matched)).toEqual({ uah: 50 * bottles, unpriced: 0 })
  })

  it("chooses nothing that was not judged until the Member picks", () => {
    const { items } = shoppingList()
    const unjudged = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
      {
        itemId: planIds.milk,
        unjudged: true,
        candidates: [{ productId: "soap", title: "Milk soap", price: 35, unit: "pcs", inStock: true }],
        suggestion: null
      }
    ])
    const matched = matchedItems(items, unjudged, new Map())
    expect(cartLines(matched)).toEqual([])
    expect(estimatedTotal(matched)).toEqual({ uah: 0, unpriced: 0 })
    const picked = new Map(items.map((item) => [item.id, SilpoProductId.make("soap")]))
    expect(cartLines(matchedItems(items, unjudged, picked))).toHaveLength(1)
  })

  it("leaves out what is ticked as already at home", () => {
    const { items } = shoppingList()
    const ticked = withPendingTicks(items, new Map(items.map((item) => [item.id, true])))
    expect(matchedItems(ticked, matches, new Map())).toEqual([])
  })
})

describe("what Silpo answered", () => {
  it("still fits a line until it is renamed or removed", () => {
    const { items } = shoppingList()
    const answer = { matches, names: new Map(items.map((item) => [item.id, item.name])) }
    expect(stillFitting(items, answer)).toEqual(matches)
    expect(stillFitting(items, undefined)).toEqual([])
    const renamed = items.map((item) => (item.id === planIds.milk ? { ...item, name: "Oat milk" } : item))
    expect(stillFitting(renamed, answer)).toEqual([])
    expect(stillFitting([], answer)).toEqual([])
  })

  it("tells what stands between the Member and a filled cart", () => {
    expect(silpoProblem(new SilpoCartRefused({ reason: "NotConnected" }))).toBe("notConnected")
    expect(silpoProblem(new SilpoCartRefused({ reason: "ReauthorizationRequired" }))).toBe("reauthorize")
    expect(silpoProblem({ _tag: "UnexpectedFailure" })).toBe("failed")
  })
})

describe("what a line says about home", () => {
  const line = (amount: number, checked: boolean, home: unknown) =>
    Schema.decodeUnknownSync(ShoppingListItem)({
      id: planIds.milk,
      name: "Milk",
      amount: { quantity: amount, unit: "ml" },
      checked,
      source: "plan",
      home
    })
  const ml = (quantity: number) => ({ quantity, unit: "ml" })

  it("never writes the line's own figure a second time", () => {
    expect(lineHint(line(200, false, { _tag: "Part", atHome: ml(200) }))).toMatchObject({ same: true })
    const maybe = { _tag: "Maybe", name: "oat milk", amount: ml(200), accepted: false }
    expect(lineHint(line(200, false, maybe))).toEqual({ _tag: "Maybe", name: "oat milk", amount: Option.none() })
  })

  it("drops a hint the Member has answered by the tick", () => {
    expect(lineHint(line(200, false, { _tag: "Covered", declined: true }))).toEqual({ _tag: "None" })
    expect(lineHint(line(200, true, { _tag: "Covered" }))).toEqual({ _tag: "AtHome" })
    const maybe = { _tag: "Maybe", name: "oat milk", amount: null, accepted: true }
    expect(lineHint(line(200, true, maybe))).toEqual({ _tag: "AtHome" })
    expect(lineHint(line(200, true, { ...maybe, accepted: false }))).toEqual({ _tag: "None" })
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
