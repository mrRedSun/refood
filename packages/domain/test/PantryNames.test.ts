import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  clearsMany,
  HouseholdId,
  mergePantryChanges,
  NamedPantryChange,
  PantryItem,
  PantryItemId,
  planPantry,
  resolvePantryChanges
} from "../src/index.ts"

const householdId = HouseholdId.make("00000000-0000-4000-8000-0000000000aa")
const id = (index: number) => PantryItemId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`)
const measured = (quantity: number, unit: string) => ({ _tag: "Measured", amount: { quantity, unit } })
const staple = (level: string) => ({ _tag: "Staple", level })
const decodeItem = Schema.decodeUnknownSync(PantryItem)
const item = (index: number, name: string, stock: unknown, place = "pantry") =>
  decodeItem({ id: id(index), householdId, name, place, stock, version: 3 })
const named = Schema.decodeUnknownSync(Schema.Array(NamedPantryChange))

/** What the changes do to the items, as the planner writes it. */
const done = (items: readonly PantryItem[], ...changes: readonly unknown[]) =>
  Result.getOrThrow(
    Result.flatMap(resolvePantryChanges(items, named(changes)), (found) => planPantry(items, found))
  ).map((write) =>
    write._tag === "Remove"
      ? ["Remove", write.before.name]
      : [write._tag, write.fields.name, write.fields.place, write.fields.stock]
  )

const refused = (items: readonly PantryItem[], ...changes: readonly unknown[]) =>
  Option.getOrThrow(Result.getFailure(resolvePantryChanges(items, named(changes))))

const milk = item(1, "молоко", measured(1000, "ml"), "fridge")
const salt = item(2, "сіль", staple("onHand"), "spices")
const oatMilk = item(3, "вівсяне молоко", measured(1000, "ml"))

describe("resolvePantryChanges", () => {
  it("takes an amount from the item of that name, not from one that shares a word", () => {
    assert.deepStrictEqual(done([oatMilk, milk], { _tag: "Use", name: "Молоко", used: { quantity: 0.5, unit: "l" } }), [
      ["Update", "молоко", "fridge", measured(500, "ml")]
    ] as never)
  })

  it("marks a used-up staple out and removes a used-up measured item", () => {
    assert.deepStrictEqual(done([milk, salt], { _tag: "Use", name: "сіль", used: "all" }), [
      ["Update", "сіль", "spices", staple("out")]
    ] as never)
    assert.deepStrictEqual(done([milk, salt], { _tag: "Use", name: "молоко", used: "all" }), [["Remove", "молоко"]])
  })

  it("names the items that share a word when none has the name", () => {
    const error = refused([oatMilk], { _tag: "Remove", name: "молоко" })
    assert.strictEqual(error._tag, "PantryNameNotFound")
    assert.deepStrictEqual(error._tag === "PantryNameNotFound" ? error.similar : [], ["вівсяне молоко"])
  })

  it("asks for the place when the name is in two, unless only one fits the amount", () => {
    const frozen = item(4, "молоко", measured(2, "piece"), "freezer")
    assert.strictEqual(refused([milk, frozen], { _tag: "Remove", name: "молоко" })._tag, "PantryNameAmbiguous")
    assert.deepStrictEqual(done([milk, frozen], { _tag: "Remove", name: "молоко", place: "freezer" }), [
      ["Remove", "молоко"]
    ])
    assert.deepStrictEqual(
      done([milk, frozen], { _tag: "Use", name: "молоко", used: { quantity: 1, unit: "piece" } }),
      [["Update", "молоко", "freezer", measured(1, "piece")]] as never
    )
  })

  it("says a staple is there again instead of putting a measured item beside it", () => {
    const empty = item(2, "сіль", staple("out"), "spices")
    assert.deepStrictEqual(done([empty], { _tag: "Add", name: "сіль", amount: { quantity: 1, unit: "kg" } }), [
      ["Update", "сіль", "spices", staple("onHand")]
    ] as never)
  })

  it("keeps food added without an amount as on hand, but asks how much of a measured one", () => {
    assert.deepStrictEqual(done([], { _tag: "Add", name: "хліб" }), [
      ["Create", "хліб", "spices", staple("onHand")]
    ] as never)
    assert.strictEqual(refused([milk], { _tag: "Add", name: "молоко" })._tag, "PantryAmountNeeded")
  })

  it("renames, moves and sets an amount", () => {
    assert.deepStrictEqual(
      done([milk], {
        _tag: "Set",
        name: "молоко",
        rename: "кефір",
        moveTo: "pantry",
        amount: { quantity: 200, unit: "ml" }
      }),
      [["Update", "кефір", "pantry", measured(200, "ml")]] as never
    )
  })
})

describe("clearsMany", () => {
  const removals = (count: number) => named(Array.from({ length: count }, () => ({ _tag: "Remove", name: "x" })))

  it("lets ten items be cleared at once and no more", () => {
    assert.isFalse(clearsMany(removals(10)))
    assert.isTrue(clearsMany(removals(11)))
  })

  it("does not count food that is added or partly used", () => {
    const kept = named(Array.from({ length: 20 }, () => ({ _tag: "Add", name: "x" })))
    assert.isFalse(clearsMany(kept))
  })
})

describe("mergePantryChanges", () => {
  const after = { ...milk, stock: item(1, "молоко", measured(500, "ml")).stock }

  it("keeps one entry for an item changed twice, from its first state to its last", () => {
    const merged = mergePantryChanges([
      { _tag: "Changed", before: milk, after },
      { _tag: "Removed", before: after, shortBy: Option.none() }
    ])
    assert.deepStrictEqual(merged, [{ _tag: "Removed", before: milk, shortBy: Option.none() }])
  })

  it("forgets an item that was added and removed again", () => {
    assert.deepStrictEqual(
      mergePantryChanges([
        { _tag: "Added", after: milk },
        { _tag: "Removed", before: milk, shortBy: Option.none() }
      ]),
      []
    )
  })
})
