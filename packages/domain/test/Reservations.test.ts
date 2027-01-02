import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  checkReservations,
  freePantry,
  IsoDate,
  type Hold,
  type Ingredient,
  MealSlotId,
  PantryItem,
  PantryItemId,
  pantryForMeals,
  PantryChange,
  PositiveQuantity,
  putBack,
  ReservationInput,
  type Reservation,
  takenBy,
  unmarkedMeals
} from "../src/index.ts"

const mince = PantryItemId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b01")
const salt = PantryItemId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b02")
const unknown = PantryItemId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b03")
const tuesday = MealSlotId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c01")
const friday = MealSlotId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02")

const item = (id: PantryItemId, name: string, stock: unknown) =>
  Schema.decodeUnknownSync(PantryItem)({
    id,
    householdId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3d00",
    name,
    place: "freezer",
    stock,
    version: 3
  })

const grams = (quantity: number) => ({ _tag: "Measured", amount: { quantity, unit: "g" } })
const pantry = [item(mince, "mince", grams(800)), item(salt, "salt", { _tag: "Staple", level: "onHand" })]

const reserved = (pantryItemId: PantryItemId, quantity: number): Reservation => ({
  pantryItemId,
  amount: { quantity: PositiveQuantity.make(quantity), unit: "g" }
})

const hold = (slotId: MealSlotId, quantity: number, date = "2027-01-05"): Hold => ({
  slotId,
  date: IsoDate.make(date),
  ...reserved(mince, quantity)
})

const amounts = (items: readonly PantryItem[]) =>
  items.map(({ name, stock }) => [name, stock._tag === "Measured" ? stock.amount.quantity : stock.level])

const line = (name: string, quantity: number): Ingredient => ({
  name,
  amount: Option.some({ quantity: PositiveQuantity.make(quantity), unit: "g" }),
  confidence: Option.none(),
  grams: Option.none(),
  nutrition: Option.none()
})

describe("meals nobody marked", () => {
  it("are the ones before today that hold food, each once", () => {
    const holds = [
      hold(tuesday, 200, "2027-01-05"),
      { ...hold(tuesday, 1, "2027-01-05"), pantryItemId: salt },
      hold(friday, 300, "2027-01-08")
    ]
    const found = (today: string) =>
      unmarkedMeals(holds, IsoDate.make(today)).map(({ date, reserved, slotId }) => [slotId, date, reserved.length])

    assert.deepStrictEqual(found("2027-01-05"), [])
    assert.deepStrictEqual(found("2027-01-08"), [[tuesday, "2027-01-05", 2]])
    assert.deepStrictEqual(found("2027-01-09"), [
      [tuesday, "2027-01-05", 2],
      [friday, "2027-01-08", 1]
    ])
  })
})

describe("what the Pantry still offers", () => {
  it("leaves out what meals hold, and an item held whole", () => {
    assert.deepStrictEqual(amounts(freePantry(pantry, [hold(tuesday, 500)])), [
      ["mince", 300],
      ["salt", "onHand"]
    ])
    assert.deepStrictEqual(amounts(freePantry(pantry, [hold(tuesday, 500), hold(friday, 300)])), [["salt", "onHand"]])
  })

  it("offers a meal being shopped for what it holds and needs itself", () => {
    const meals = [{ slotIds: [tuesday], lines: [line("mince", 200)] }]
    // 300 are free, and 200 of the 500 held for Tuesday are what Tuesday needs.
    assert.deepStrictEqual(amounts(pantryForMeals(pantry, [hold(tuesday, 500)], meals))[0], ["mince", 500])
  })

  it("does not offer another meal what is held for a cooked one", () => {
    const meals = [
      { slotIds: [tuesday], lines: [] },
      { slotIds: [friday], lines: [line("mince", 400)] }
    ]
    assert.deepStrictEqual(amounts(pantryForMeals(pantry, [hold(tuesday, 500)], meals))[0], ["mince", 300])
  })

  describe("for a meal shopped for twice, with its MealPrep and on its own day", () => {
    const twice = [
      { slotIds: [tuesday], lines: [line("mince", 200)] },
      { slotIds: [tuesday], lines: [line("mince", 200)] }
    ]
    const stock = [item(mince, "mince", grams(500))]
    const holds = [hold(tuesday, 200), hold(friday, 300)]

    it("offers what it holds once, and nothing held for a meal that is not shopped for", () => {
      assert.deepStrictEqual(amounts(pantryForMeals(stock, holds, twice)), [["mince", 200]])
    })

    it("offers nothing held for another meal that is shopped for and does not need it", () => {
      const meals = [...twice, { slotIds: [friday], lines: [] }]
      assert.deepStrictEqual(amounts(pantryForMeals(stock, holds, meals)), [["mince", 200]])
    })

    it("lets its MealPrep use what the days of its meals leave", () => {
      const meals = [
        { slotIds: [tuesday, friday], lines: [line("mince", 400)] },
        { slotIds: [tuesday], lines: [line("mince", 150)] }
      ]
      assert.deepStrictEqual(amounts(pantryForMeals(stock, holds, meals)), [["mince", 500]])
    })
  })
})

const decodeWanted = Schema.decodeUnknownSync(Schema.Array(ReservationInput))
const decodeChanges = Schema.decodeUnknownSync(Schema.Array(PantryChange))

describe("reserving food", () => {
  const check = (wanted: readonly unknown[], others: readonly Hold[] = []) =>
    checkReservations(decodeWanted(wanted), pantry, others)

  const refusal = (result: ReturnType<typeof check>) =>
    Result.match(result, { onFailure: (e) => e, onSuccess: () => null })

  it("takes an amount that is free, in the item's unit, one entry for an item", () => {
    const result = check(
      [
        { pantryItemId: mince, amount: { quantity: 0.2, unit: "kg" } },
        { pantryItemId: mince, amount: { quantity: 300, unit: "g" } }
      ],
      [hold(friday, 300)]
    )
    assert.deepStrictEqual(Result.getOrThrow(result), [reserved(mince, 500)])
  })

  it("refuses more than is left, and says how much is free", () => {
    const more = refusal(check([{ pantryItemId: mince, amount: { quantity: 600, unit: "g" } }], [hold(friday, 300)]))
    assert.strictEqual(more?._tag, "PantryAmountNotFree")
    assert.deepStrictEqual(
      more?._tag === "PantryAmountNotFree"
        ? Option.map(more.free, ({ quantity, unit }): unknown[] => [quantity, unit])
        : null,
      Option.some([500, "g"])
    )
    const nothing = refusal(check([{ pantryItemId: mince, amount: { quantity: 1, unit: "g" } }], [hold(friday, 800)]))
    assert.deepStrictEqual(nothing?._tag === "PantryAmountNotFree" ? nothing.free : null, Option.none())
  })

  it("refuses a staple, another measure and an item that is not there", () => {
    assert.strictEqual(
      refusal(check([{ pantryItemId: salt, amount: { quantity: 1, unit: "g" } }]))?._tag,
      "PantryUnitMismatch"
    )
    assert.strictEqual(
      refusal(check([{ pantryItemId: mince, amount: { quantity: 1, unit: "ml" } }]))?._tag,
      "PantryUnitMismatch"
    )
    assert.strictEqual(
      refusal(check([{ pantryItemId: unknown, amount: { quantity: 1, unit: "g" } }]))?._tag,
      "PantryItemNotFound"
    )
  })
})

describe("eating a meal", () => {
  it("takes what is reserved, or what is left when that is less", () => {
    const { took, changes } = takenBy([reserved(mince, 900), reserved(unknown, 5)], pantry)
    assert.deepStrictEqual(took, [reserved(mince, 800)])
    assert.deepStrictEqual(
      changes,
      decodeChanges([
        { _tag: "Use", itemId: mince, version: 3, used: { _tag: "Part", amount: { quantity: 800, unit: "g" } } }
      ])
    )
  })

  it("puts back what it took, and names food whose item is gone", () => {
    const { changes, gone } = putBack([reserved(mince, 500), reserved(unknown, 5)], pantry)
    assert.deepStrictEqual(changes, decodeChanges([{ _tag: "Set", itemId: mince, version: 3, stock: grams(1300) }]))
    assert.deepStrictEqual(gone, [reserved(unknown, 5)])
  })
})
