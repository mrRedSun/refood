import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  boughtChanges,
  PantryChange,
  PantryItem,
  PantryName,
  planPantry,
  type PantryWrite,
  PositiveQuantity
} from "../src/index.ts"

const details = {
  description: "Tomato sauce",
  madeOn: "2027-01-02",
  bestBefore: "2027-04-02",
  howToUse: "Thaw overnight",
  recipeId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01",
  origin: "member"
}

const item = (homeMade: unknown) =>
  Schema.decodeUnknownSync(PantryItem)({
    id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b01",
    householdId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3d00",
    name: "Tomato sauce",
    place: "freezer",
    stock: { _tag: "Measured", amount: { quantity: 500, unit: "ml" } },
    version: 0,
    ...(homeMade === undefined ? {} : { homeMade })
  })

const change = Schema.decodeUnknownSync(PantryChange)
const add = (extra: Record<string, unknown> = {}) =>
  change({
    _tag: "Add",
    name: "tomato sauce",
    stock: { _tag: "Measured", amount: { quantity: 200, unit: "ml" } },
    ...extra
  })
const set = (homeMade: unknown) =>
  change({ _tag: "Set", itemId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b01", version: 0, homeMade })

const writes = (items: readonly PantryItem[], changes: readonly PantryChange[], writer?: "member" | "chef") =>
  Result.getOrThrow(planPantry(items, changes, writer))

const detailsOf = (write: PantryWrite | undefined) =>
  write === undefined || write._tag === "Remove"
    ? null
    : Option.getOrNull(
        Option.map(write.fields.homeMade, (homeMade) => ({
          description: Option.getOrNull(homeMade.description),
          madeOn: Option.getOrNull<string>(homeMade.madeOn),
          bestBefore: Option.getOrNull<string>(homeMade.bestBefore),
          howToUse: Option.getOrNull(homeMade.howToUse),
          origin: homeMade.origin
        }))
      )

describe("food made at home", () => {
  it("is nothing for an item that does not say", () => {
    assert.isTrue(Option.isNone(item(undefined).homeMade))
  })

  it("is added as an item of its own, beside one of the same food", () => {
    const [write] = writes([item(undefined)], [add({ homeMade: { madeOn: "2027-01-02" } })], "chef")
    assert.strictEqual(write?._tag, "Create")
    assert.deepStrictEqual(detailsOf(write), {
      description: null,
      madeOn: "2027-01-02",
      bestBefore: null,
      howToUse: null,
      origin: "chef"
    })
  })

  it("is not joined by food that was bought", () => {
    assert.strictEqual(writes([item(details)], [add()])[0]?._tag, "Create")
    const bought = boughtChanges(
      [
        {
          name: PantryName.make("tomato sauce"),
          stock: { _tag: "Measured", amount: { quantity: PositiveQuantity.make(200), unit: "ml" } },
          place: "pantry"
        }
      ],
      [item(details)]
    )
    assert.deepStrictEqual(
      bought.map(({ _tag }) => _tag),
      ["Add"]
    )
  })

  it("has its details changed one by one, keeping the rest", () => {
    const [write] = writes([item(details)], [set({ bestBefore: "2027-05-01" })], "chef")
    assert.deepStrictEqual(detailsOf(write), {
      description: "Tomato sauce",
      madeOn: "2027-01-02",
      bestBefore: "2027-05-01",
      howToUse: "Thaw overnight",
      origin: "member"
    })
  })

  it("keeps the least trusted origin of its words", () => {
    const [write] = writes([item(details)], [set({ howToUse: "Boil it" })])
    assert.strictEqual(detailsOf(write)?.origin, "outside")
  })

  it("can be cleared, and a change of nothing writes nothing", () => {
    assert.isNull(detailsOf(writes([item(details)], [set(null)])[0]))
    assert.deepStrictEqual(writes([item(details)], [set({ madeOn: "2027-01-02" })], "member"), [])
  })
})
