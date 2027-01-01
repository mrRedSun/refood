import { describe, expect, it } from "vitest"
import { changeFrom, draftOf, emptyDraft, placeOf, rebaseDraft } from "../src/features/pantry/model/form.ts"
import { pantryItem } from "./pantryFixtures.ts"

const milk = pantryItem(1, "Milk", "fridge", { quantity: 1500, unit: "ml" }, 2)
const salt = pantryItem(3, "Salt", "spices", "low")

describe("the item form", () => {
  it("adds what was typed, with a comma or a point", () => {
    const draft = { ...emptyDraft(undefined), name: "  Молоко ", quantity: "1,5", unit: "l" as const }
    expect(changeFrom(draft, undefined, [])).toEqual({
      _tag: "Change",
      change: {
        _tag: "Add",
        name: "Молоко",
        place: "fridge",
        stock: { _tag: "Measured", amount: { quantity: 1.5, unit: "l" } }
      }
    })
  })

  it("refuses a missing name and an amount that is none", () => {
    const draft = { ...emptyDraft(undefined), quantity: "2" }
    expect(changeFrom(draft, undefined, [])).toEqual({ _tag: "Invalid", field: "name" })
    for (const quantity of ["", "0", "-1", "two"]) {
      expect(changeFrom({ ...draft, name: "Rice", quantity }, undefined, [])).toEqual({
        _tag: "Invalid",
        field: "amount"
      })
    }
  })

  it("puts a new item where its food usually goes, until a place is picked", () => {
    const placed = (name: string, kind: "amount" | "staple" = "amount") => ({ ...emptyDraft(undefined), name, kind })
    expect(placeOf(placed(""), [])).toBe("pantry")
    expect(placeOf(placed("", "staple"), [])).toBe("spices")
    expect(placeOf(placed("Курячого філе"), [])).toBe("fridge")
    expect(placeOf(placed("Oil", "staple"), [])).toBe("pantry")
    expect(placeOf({ ...placed("Milk"), place: "freezer", placeChosen: true }, [])).toBe("freezer")
    expect(changeFrom({ ...placed("Eggs"), quantity: "10" }, undefined, [])).toMatchObject({
      change: { place: "fridge" }
    })
  })

  it("keeps the place of a food the Pantry already holds", () => {
    expect(placeOf({ ...emptyDraft(undefined), name: "salt" }, [salt])).toBe("spices")
    const moved = pantryItem(4, "Milk", "pantry", "onHand")
    expect(placeOf({ ...emptyDraft(undefined), name: "milk" }, [moved])).toBe("pantry")
  })

  it("starts a new item in the place being shown", () => {
    expect(emptyDraft("freezer")).toMatchObject({ place: "freezer", placeChosen: true })
  })

  it("shows an item as it is listed, and sends only what was changed", () => {
    const draft = draftOf(milk, "uk")
    expect(draft).toMatchObject({ quantity: "1,5", unit: "l" })
    expect(changeFrom(draft, milk, [])).toEqual({ _tag: "Unchanged" })
    expect(changeFrom({ ...draft, place: "freezer" }, milk, [])).toEqual({
      _tag: "Change",
      change: { _tag: "Set", itemId: milk.id, version: 2, place: "freezer" }
    })
    expect(changeFrom({ ...draft, quantity: "1500", unit: "ml" }, milk, [])).toEqual({ _tag: "Unchanged" })
    expect(changeFrom({ ...draftOf(salt, "en"), level: "out" }, salt, [])).toMatchObject({
      change: { stock: { _tag: "Staple", level: "out" } }
    })
  })

  it("takes the fields the Member left alone from what somebody else wrote", () => {
    const typed = { ...draftOf(milk, "en"), name: "Oat milk" }
    const theirs = pantryItem(1, "Milk", "freezer", { quantity: 500, unit: "ml" }, 3)
    expect(rebaseDraft(typed, milk, theirs, "en")).toMatchObject({
      name: "Oat milk",
      place: "freezer",
      quantity: "500",
      unit: "ml"
    })
  })
})
