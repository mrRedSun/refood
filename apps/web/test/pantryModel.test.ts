import { pantryScaled } from "@refood/domain"
import { AggregateVersion, HouseholdId, PantryItem, PantryItemId } from "@refood/domain"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { groupByPlace, searchItems } from "../src/features/pantry/model/list.ts"
import { stepQuantity } from "../src/features/pantry/model/stock.ts"
import { changeOf, repeatOn, shownItem, tapped, type Taps } from "../src/features/pantry/model/taps.ts"
import { pantryItem } from "./pantryFixtures.ts"

describe("steps", () => {
  it("steps pieces by one", () => {
    expect(stepQuantity(10, "piece", 1)).toBe(11)
    expect(stepQuantity(1, "piece", -1)).toBe(0)
  })

  it("steps grams and millilitres by a round step for the size", () => {
    expect(stepQuantity(40, "g", 1)).toBe(50)
    expect(stepQuantity(300, "g", 1)).toBe(350)
    expect(stepQuantity(1000, "ml", -1)).toBe(900)
    expect(stepQuantity(3000, "g", 1)).toBe(3500)
  })

  it("goes back where it came from, across the sizes", () => {
    for (const quantity of [10, 50, 100, 450, 500, 1900, 2000, 2500]) {
      expect(stepQuantity(stepQuantity(quantity, "g", 1), "g", -1)).toBe(quantity)
      expect(stepQuantity(stepQuantity(quantity, "g", -1), "g", 1)).toBe(quantity)
    }
  })

  it("rounds an odd amount to the step, never below nothing", () => {
    expect(stepQuantity(330, "g", 1)).toBe(350)
    expect(stepQuantity(330, "g", -1)).toBe(300)
    expect(stepQuantity(7, "g", -1)).toBe(0)
  })

  it("never passes the largest amount", () => {
    expect(stepQuantity(1_000_000, "g", 1)).toBe(1_000_000)
  })
})

describe("amounts as shown", () => {
  it("reads kilograms and litres from a thousand, and leaves pieces and nothing alone", () => {
    expect(pantryScaled({ quantity: 950, unit: "g" })).toEqual({ quantity: 950, unit: "g" })
    expect(pantryScaled({ quantity: 1500, unit: "g" })).toEqual({ quantity: 1.5, unit: "kg" })
    expect(pantryScaled({ quantity: 2000, unit: "ml" })).toEqual({ quantity: 2, unit: "l" })
    expect(pantryScaled({ quantity: 1200, unit: "piece" })).toEqual({ quantity: 1200, unit: "piece" })
    expect(pantryScaled({ quantity: 0, unit: "g" })).toEqual({ quantity: 0, unit: "g" })
  })
})

/** The taps, which the test expects to have come to something. */
const some = (taps: Taps | undefined): Taps => {
  if (taps === undefined) throw new Error("the taps came to nothing")
  return taps
}

const milk = pantryItem(1, "Milk", "fridge", { quantity: 1000, unit: "ml" }, 3)
const eggs = pantryItem(2, "Eggs", "fridge", { quantity: 1, unit: "piece" })
const salt = pantryItem(3, "Salt", "spices", "onHand")

describe("collecting taps", () => {
  it("makes one change of several taps, at the version first read", () => {
    const once = tapped(undefined, milk, { _tag: "Step", direction: -1 })
    const thrice = tapped(tapped(once, milk, { _tag: "Step", direction: -1 }), milk, { _tag: "Step", direction: -1 })
    expect(changeOf(some(thrice), AggregateVersion.make(3))).toEqual({
      _tag: "Set",
      itemId: milk.id,
      version: 3,
      stock: { _tag: "Measured", amount: { quantity: 700, unit: "ml" } }
    })
    expect(shownItem(milk, thrice).stock).toEqual({ _tag: "Measured", amount: { quantity: 700, unit: "ml" } })
  })

  it("comes to nothing when the taps cancel out", () => {
    const up = tapped(undefined, milk, { _tag: "Step", direction: 1 })
    expect(tapped(up, milk, { _tag: "Step", direction: -1 })).toBeUndefined()
  })

  it("uses the item up when its amount reaches zero", () => {
    const gone = tapped(undefined, eggs, { _tag: "Step", direction: -1 })
    expect(changeOf(some(gone), eggs.version)).toMatchObject({ _tag: "Use", used: { _tag: "All" } })
  })

  it("turns a staple through on hand, low and out", () => {
    const low = tapped(undefined, salt, { _tag: "Cycle" })
    const out = tapped(low, salt, { _tag: "Cycle" })
    expect(changeOf(some(out), salt.version)).toMatchObject({ stock: { _tag: "Staple", level: "out" } })
    expect(tapped(out, salt, { _tag: "Cycle" })).toBeUndefined()
  })

  it("repeats the same steps on what somebody else left", () => {
    const twice = tapped(tapped(undefined, milk, { _tag: "Step", direction: 1 }), milk, { _tag: "Step", direction: 1 })
    const theirs = pantryItem(1, "Milk", "fridge", { quantity: 500, unit: "ml" }, 4)
    expect(changeOf(some(repeatOn(some(twice), theirs)), theirs.version)).toMatchObject({
      version: 4,
      stock: { amount: { quantity: 700, unit: "ml" } }
    })
  })
})

describe("the list", () => {
  const items = [milk, eggs, salt]

  it("groups by place, in the order of the places", () => {
    expect(groupByPlace(items).map((group) => [group.place, group.items.length])).toEqual([
      ["fridge", 2],
      ["freezer", 0],
      ["pantry", 0],
      ["spices", 1]
    ])
  })

  it("searches names whatever their case, in either language", () => {
    expect(searchItems(items, " MIL ").map((item) => item.name)).toEqual(["Milk"])
    const buckwheat = pantryItem(4, "Гречка ядриця", "pantry", { quantity: 800, unit: "g" })
    expect(searchItems([buckwheat], "ЯДР")).toHaveLength(1)
    expect(searchItems(items, "")).toHaveLength(3)
  })
})

describe("fixtures", () => {
  it("are PantryItems", () => {
    expect(Schema.is(PantryItem)(milk)).toBe(true)
    expect(milk.id).toBe(PantryItemId.make(milk.id))
    expect(milk.householdId).toBe(HouseholdId.make(milk.householdId))
  })
})
