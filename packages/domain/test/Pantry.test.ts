import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  AggregateVersion,
  HouseholdId,
  matchNeed,
  matchStock,
  PantryChange,
  PantryItem,
  PantryItemId,
  PantryStock,
  type PantryWrite,
  planPantry,
  ShoppingNeed,
  sortPantry
} from "../src/index.ts"

const householdId = HouseholdId.make("00000000-0000-4000-8000-0000000000aa")
const id = (index: number) => PantryItemId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`)
const measured = (quantity: number, unit: string) => ({ _tag: "Measured", amount: { quantity, unit } })
const staple = (level: string) => ({ _tag: "Staple", level })
const stock = Schema.decodeUnknownSync(PantryStock)
const decodeItem = Schema.decodeUnknownSync(PantryItem)
const item = (index: number, name: string, held: unknown, place = "pantry") =>
  decodeItem({ id: id(index), householdId, name, place, stock: held, version: 3 })
const change = Schema.decodeUnknownSync(PantryChange)
const add = (name: string, held: unknown, place?: string) =>
  change({ _tag: "Add", name, stock: held, ...(place === undefined ? {} : { place }) })
const part = (quantity: number, unit: string) => ({ _tag: "Part", amount: { quantity, unit } })
const use = (index: number, used: unknown) => change({ _tag: "Use", itemId: id(index), version: 3, used })

const plan = (current: readonly PantryItem[], ...changes: readonly PantryChange[]) =>
  Result.getOrThrow(planPantry(current, changes))
const refusal = (current: readonly PantryItem[], ...changes: readonly PantryChange[]) =>
  Option.getOrThrow(Result.getFailure(planPantry(current, changes)))

/** What a plan writes, as plain values. */
const shown = (writes: readonly PantryWrite[]) =>
  writes.map((write) => {
    switch (write._tag) {
      case "Create":
        return ["Create", write.fields.name, write.fields.place, write.fields.stock]
      case "Update":
        return ["Update", write.fields.name, write.fields.place, write.fields.stock]
      case "Remove":
        return [
          "Remove",
          write.before.name,
          Option.getOrNull(Option.map(write.shortBy, ({ quantity, unit }) => `${String(quantity)} ${unit}`))
        ]
    }
  })

describe("planPantry: Add", () => {
  it("makes one item of two amounts of one food", () => {
    assert.deepStrictEqual(shown(plan([], add("Flour", measured(1, "kg")), add("flour", measured(1, "kg")))), [
      ["Create", "Flour", "pantry", stock(measured(2000, "g"))]
    ])
    assert.deepStrictEqual(shown(plan([item(1, "Flour", measured(1000, "g"))], add("FLOUR", measured(1, "kg")))), [
      ["Update", "Flour", "pantry", stock(measured(2000, "g"))]
    ])
  })

  it("takes the same words in any order, case, spacing or Unicode form as one food", () => {
    const current = [item(1, "Куряче філе", measured(500, "g"), "fridge")]
    const writes = plan(current, add("  філе   КУРЯЧЕ ".normalize("NFD"), measured(100, "g")))
    assert.deepStrictEqual(shown(writes), [["Update", "Куряче філе", "fridge", stock(measured(600, "g"))]])
  })

  it("counts ten eggs in pieces, and adds grams of them as a second item", () => {
    const eggs = plan([], add("яйця", measured(10, "piece")))
    assert.deepStrictEqual(shown(eggs), [["Create", "яйця", "pantry", stock(measured(10, "piece"))]])
    const current = [item(1, "яйця", measured(10, "piece"))]
    assert.deepStrictEqual(shown(plan(current, add("яйця", measured(200, "g")))), [
      ["Create", "яйця", "pantry", stock(measured(200, "g"))]
    ])
  })

  it("puts a staple among the spices, and sets the level of one that is there", () => {
    assert.deepStrictEqual(shown(plan([], add("Salt", staple("onHand")))), [
      ["Create", "Salt", "spices", stock(staple("onHand"))]
    ])
    assert.deepStrictEqual(shown(plan([item(1, "Salt", staple("out"), "spices")], add("salt", staple("onHand")))), [
      ["Update", "Salt", "spices", stock(staple("onHand"))]
    ])
  })

  it("chooses the item in the given place, or else the older one", () => {
    const current = [item(1, "milk", measured(1, "ml"), "fridge"), item(2, "milk", measured(2, "ml"), "pantry")]
    const into = (place?: string) => plan(current, add("milk", measured(10, "ml"), place))
    assert.deepStrictEqual(shown(into()), [["Update", "milk", "fridge", stock(measured(11, "ml"))]])
    assert.deepStrictEqual(shown(into("pantry")), [["Update", "milk", "pantry", stock(measured(12, "ml"))]])
    assert.deepStrictEqual(shown(into("freezer")), [["Update", "milk", "fridge", stock(measured(11, "ml"))]])
  })

  it("converts kitchen measures, and refuses one it cannot convert by naming the units", () => {
    assert.deepStrictEqual(shown(plan([], add("milk", measured(2, "cup")))), [
      ["Create", "milk", "pantry", stock(measured(500, "ml"))]
    ])
    const refused = refusal([], add("jackfruit", measured(1, "cup")))
    assert.deepStrictEqual(
      refused._tag === "PantryUnitNotConvertible" && [refused.itemName, refused.unit, refused.accepted],
      ["jackfruit", "cup", ["g", "ml", "piece"]]
    )
  })

  it("refuses an amount beyond what an item can hold", () => {
    assert.strictEqual(refusal([], add("flour", measured(2000, "kg")))._tag, "PantryAmountTooLarge")
    const current = [item(1, "flour", measured(900_000, "g"))]
    assert.strictEqual(refusal(current, add("flour", measured(200, "kg")))._tag, "PantryAmountTooLarge")
  })

  it("holds at most 500 items, unless the same list removes one", () => {
    const full = Array.from({ length: 500 }, (_, index) => item(index + 1, `food ${String(index)}`, staple("onHand")))
    assert.strictEqual(refusal(full, add("one more", staple("onHand")))._tag, "PantryFull")
    const remove = change({ _tag: "Remove", itemId: id(1), version: 3 })
    assert.strictEqual(plan(full, add("one more", staple("onHand")), remove).length, 2)
  })
})

describe("planPantry: Use, Set and Remove", () => {
  const milk = item(1, "milk", measured(1000, "ml"), "fridge")

  it("takes away, removes what reaches zero, and says when there was less than asked", () => {
    assert.deepStrictEqual(shown(plan([milk], use(1, part(0.5, "l")))), [
      ["Update", "milk", "fridge", stock(measured(500, "ml"))]
    ])
    assert.deepStrictEqual(shown(plan([milk], use(1, part(1, "l")))), [["Remove", "milk", null]])
    assert.deepStrictEqual(shown(plan([milk], use(1, part(1.5, "l")))), [["Remove", "milk", "500 ml"]])
    assert.deepStrictEqual(shown(plan([milk], use(1, { _tag: "All" }))), [["Remove", "milk", null]])
  })

  it("sets a used-up staple to out and keeps it", () => {
    const oil = item(1, "oil", staple("low"), "spices")
    assert.deepStrictEqual(shown(plan([oil], use(1, { _tag: "All" }))), [
      ["Update", "oil", "spices", stock(staple("out"))]
    ])
    assert.strictEqual(refusal([oil], use(1, part(5, "ml")))._tag, "PantryUnitMismatch")
  })

  it("refuses an amount that measures something else", () => {
    const refused = refusal([milk], use(1, part(2, "piece")))
    assert.deepStrictEqual(
      refused._tag === "PantryUnitMismatch" && [refused.unit, Option.getOrNull(refused.itemUnit)],
      ["piece", "ml"]
    )
  })

  it("ends in one result for several changes to one item", () => {
    const set = change({ _tag: "Set", itemId: id(1), version: 3, name: "kefir", place: "pantry" })
    assert.deepStrictEqual(shown(plan([milk], use(1, part(100, "ml")), set, use(1, part(100, "ml")))), [
      ["Update", "kefir", "pantry", stock(measured(800, "ml"))]
    ])
  })

  it("writes nothing for changes that cancel out", () => {
    assert.deepStrictEqual(plan([milk], add("milk", measured(1, "l")), use(1, part(1, "l"))), [])
  })

  it("refuses a stale version, and an item that is not there", () => {
    const stale = refusal([milk], change({ _tag: "Remove", itemId: id(1), version: 2 }))
    assert.deepStrictEqual(stale._tag === "RevisionConflict" && [stale.kind, stale.current], [
      "PantryItem",
      AggregateVersion.make(3)
    ])
    const remove = change({ _tag: "Remove", itemId: id(1), version: 3 })
    assert.strictEqual(refusal([milk], use(2, { _tag: "All" }))._tag, "PantryItemNotFound")
    assert.strictEqual(refusal([milk], remove, use(1, { _tag: "All" }))._tag, "PantryItemNotFound")
  })
})

describe("planPantry: properties", () => {
  const Thousandths = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))

  it.prop("an Add followed by the same Use leaves the item as it was", [Thousandths, Thousandths], ([had, more]) => {
    const current = [item(1, "flour", measured(had / 1000, "g"))]
    const amount = part(more / 1000, "g")
    assert.deepStrictEqual(plan(current, add("flour", measured(more / 1000, "g")), use(1, amount)), [])
  })
})

describe("matching", () => {
  const fillet = item(1, "fillet", measured(500, "g"))
  const salt = item(2, "salt", staple("onHand"))
  const held = (name: string, what: unknown, against: PantryItem) => matchStock(name, stock(what), against)
  const needed = (name: string, amount: unknown, against: PantryItem) =>
    matchNeed(Schema.decodeUnknownSync(ShoppingNeed)({ name, amount }), against)

  it("is maybe when one name holds all the words of the other, or the units differ", () => {
    assert.strictEqual(held("chicken fillet", measured(1, "g"), fillet), "maybe")
    assert.strictEqual(held("fillet", measured(1, "piece"), fillet), "maybe")
    assert.strictEqual(held("Fillet,", measured(1, "g"), fillet), "clear")
    assert.strictEqual(held("fish", measured(1, "g"), fillet), "none")
    assert.strictEqual(held("salt", measured(1, "g"), salt), "maybe")
  })

  it("lets a staple cover a need of any amount", () => {
    assert.strictEqual(needed("salt", { quantity: 5, unit: "g" }, salt), "clear")
    assert.strictEqual(needed("salt", null, salt), "clear")
    assert.strictEqual(needed("fillet", { quantity: 1, unit: "kg" }, fillet), "clear")
    assert.strictEqual(needed("fillet", null, fillet), "clear")
    assert.strictEqual(needed("chicken fillet", null, fillet), "maybe")
    assert.strictEqual(needed("chicken fillet", { quantity: 1, unit: "g" }, fillet), "maybe")
  })
})

describe("PantryName", () => {
  it.prop(
    "refuses what the database cannot store",
    [Schema.Literals(["a\u0000b", "a\ud800b", "   ", ""])],
    ([name]) => {
      assert.throws(() => add(name, staple("onHand")))
    }
  )
})

describe("sortPantry", () => {
  it("orders by place, then name in the alphabet of either language", () => {
    const items = [
      item(1, "яблука", measured(1, "piece"), "fridge"),
      item(2, "Salt", staple("onHand"), "spices"),
      item(3, "інжир", measured(1, "piece"), "fridge"),
      item(4, "peas", measured(1, "g"), "freezer")
    ]
    assert.deepStrictEqual(
      sortPantry(items).map((each) => each.name),
      ["інжир", "яблука", "peas", "Salt"]
    )
  })
})
