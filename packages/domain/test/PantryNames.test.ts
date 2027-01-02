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
  rewrittenPantryFoods,
  resolvePantryChanges,
  resolveReservations,
  NamedReservation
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
const done = (items: readonly PantryItem[], ...changes: readonly unknown[]): readonly unknown[] =>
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
    assert.deepStrictEqual(
      done([oatMilk, milk], { _tag: "Use", name: "Молоко", used: { quantity: 0.5, unit: "l" }, place: null }),
      [["Update", "молоко", "fridge", measured(500, "ml")]]
    )
  })

  it("marks a used-up staple out and removes a used-up measured item", () => {
    assert.deepStrictEqual(done([milk, salt], { _tag: "Use", name: "сіль", used: "all", place: null }), [
      ["Update", "сіль", "spices", staple("out")]
    ])
    assert.deepStrictEqual(done([milk, salt], { _tag: "Use", name: "молоко", used: "all", place: null }), [
      ["Remove", "молоко"]
    ])
  })

  it("names the items that share a word when none has the name", () => {
    const error = refused([oatMilk], { _tag: "Remove", name: "молоко", place: null })
    assert.strictEqual(error._tag, "PantryNameNotFound")
    assert.deepStrictEqual(error._tag === "PantryNameNotFound" ? error.similar : [], ["вівсяне молоко"])
  })

  it("asks for the place when the name is in two, unless only one fits the amount", () => {
    const frozen = item(4, "молоко", measured(2, "piece"), "freezer")
    assert.strictEqual(
      refused([milk, frozen], { _tag: "Remove", name: "молоко", place: null })._tag,
      "PantryNameAmbiguous"
    )
    assert.deepStrictEqual(done([milk, frozen], { _tag: "Remove", name: "молоко", place: "freezer" }), [
      ["Remove", "молоко"]
    ])
    assert.deepStrictEqual(
      done([milk, frozen], { _tag: "Use", name: "молоко", used: { quantity: 1, unit: "piece" }, place: null }),
      [["Update", "молоко", "freezer", measured(1, "piece")]]
    )
  })

  it("says a staple is there again instead of putting a measured item beside it", () => {
    const empty = item(2, "сіль", staple("out"), "spices")
    assert.deepStrictEqual(
      done([empty], { _tag: "Add", name: "сіль", amount: { quantity: 1, unit: "kg" }, level: null, place: null }),
      [["Update", "сіль", "spices", staple("onHand")]]
    )
  })

  it("keeps food added without an amount as on hand, but asks how much of a measured one", () => {
    assert.deepStrictEqual(done([], { _tag: "Add", name: "хліб", amount: null, level: null, place: null }), [
      ["Create", "Хліб", "spices", staple("onHand")]
    ])
    assert.strictEqual(
      refused([milk], { _tag: "Add", name: "молоко", amount: null, level: null, place: null })._tag,
      "PantryAmountNeeded"
    )
  })

  it("renames, moves and sets an amount", () => {
    assert.deepStrictEqual(
      done([milk], {
        _tag: "Set",
        name: "молоко",
        rename: "кефір",
        moveTo: "pantry",
        amount: { quantity: 200, unit: "ml" },
        place: null,
        level: null
      }),
      [["Update", "кефір", "pantry", measured(200, "ml")]]
    )
  })
})

describe("a share used", () => {
  const can = item(1, "молоко", measured(1900, "ml"), "fridge")
  const use = (used: string) => ({ _tag: "Use", name: "молоко", used, place: null })

  it.each([
    ["half", 950],
    ["third", 1267],
    ["quarter", 1425]
  ])("takes a %s of what the item holds, rounded to whole millilitres", (share, left) => {
    assert.deepStrictEqual(done([can], use(share)), [["Update", "молоко", "fridge", measured(left, "ml")]])
  })

  it("keeps a decimal of a few pieces, and takes a share of very little", () => {
    const eggs = item(5, "яйця", measured(7, "piece"), "fridge")
    const trace = item(6, "шафран", measured(0.03, "g"), "spices")
    assert.deepStrictEqual(done([eggs], { _tag: "Use", name: "яйця", used: "half", place: null }), [
      ["Update", "яйця", "fridge", measured(3.5, "piece")]
    ])
    assert.deepStrictEqual(done([trace], { _tag: "Use", name: "шафран", used: "half", place: null }), [
      ["Update", "шафран", "spices", measured(0.015, "g")]
    ])
  })

  it("takes it from the item that is measured, and says when how much that is is not known", () => {
    const tin = item(7, "молоко", staple("onHand"), "spices")
    assert.deepStrictEqual(done([tin, can], use("half")), [["Update", "молоко", "fridge", measured(950, "ml")]])
    assert.strictEqual(
      refused([salt], { _tag: "Use", name: "сіль", used: "half", place: null })._tag,
      "PantryShareUnknown"
    )
  })
})

describe("clearsMany", () => {
  const removals = (count: number) =>
    named(Array.from({ length: count }, () => ({ _tag: "Remove", name: "x", place: null })))

  it("lets ten items be cleared at once and no more", () => {
    assert.isFalse(clearsMany(removals(10)))
    assert.isTrue(clearsMany(removals(11)))
  })

  it("does not count food that is added or partly used", () => {
    const kept = named(
      Array.from({ length: 20 }, () => ({ _tag: "Add", name: "x", amount: null, level: null, place: null }))
    )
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

const use = (name: string, place: string | null = null) => ({
  _tag: "Use",
  name,
  place,
  used: { quantity: 1, unit: "piece" }
})
const add = (name: string) => ({ _tag: "Add", name, amount: null, level: null, place: null })
const remove = (name: string) => ({ _tag: "Remove", name, place: null })
const set = (name: string, fields: Readonly<Record<string, unknown>> = {}) => ({
  _tag: "Set",
  name,
  place: null,
  rename: null,
  amount: null,
  level: null,
  moveTo: null,
  ...fields
})

describe("rewrittenPantryFoods", () => {
  it("names a food an earlier call wrote, whatever the next change of it is", () => {
    const done = named([use("яйця", "fridge"), add("хліб")])
    const next = named([set("Яйця", { level: "onHand" }), remove("хліб"), add("хліб"), use("яйця")])
    assert.deepStrictEqual(rewrittenPantryFoods(done, next), ["Яйця", "хліб", "хліб", "яйця"])
  })

  it("lets through a food not written yet, and the same name in another place", () => {
    const done = named([use("eggs", "fridge")])
    assert.deepStrictEqual(rewrittenPantryFoods(done, named([use("milk"), use("eggs", "pantry")])), [])
  })

  it("knows a food by the name and place a Set gave it", () => {
    const done = named([set("milk", { place: "fridge", rename: "kefir", moveTo: "pantry" })])
    assert.deepStrictEqual(rewrittenPantryFoods(done, named([use("kefir", "pantry")])), ["kefir"])
  })
})

describe("food made at home, by name", () => {
  const unsaid = { description: null, madeOn: null, bestBefore: null, howToUse: null, recipeId: null }

  it("adds an item of its own beside one of the same name", () => {
    const add = { _tag: "AddMade", name: "молоко", amount: null, level: null, place: "freezer", ...unsaid }
    assert.deepStrictEqual(done([milk], add), [["Create", "Молоко", "freezer", staple("onHand")]])
  })

  it("says more of a listed food, and refuses one that is not listed", () => {
    const describeIt = { _tag: "Describe", name: "Молоко", place: null, ...unsaid, howToUse: "Закип'ятіть." }
    assert.deepStrictEqual(done([milk], describeIt), [["Update", "молоко", "fridge", milk.stock]])
    assert.strictEqual(refused([salt], describeIt)._tag, "PantryNameNotFound")
  })
})

describe("resolveReservations", () => {
  const wanted = Schema.decodeUnknownSync(Schema.Array(NamedReservation))

  it("names the item of each reservation, or refuses them all", () => {
    const amount = { quantity: 200, unit: "ml" }
    const found = resolveReservations([oatMilk, milk], wanted([{ name: "Молоко", place: null, amount }]))
    assert.deepStrictEqual(
      Result.getOrThrow(found).map((reservation) => [reservation.pantryItemId, reservation.amount.unit]),
      [[milk.id, "ml"]]
    )
    const oneUnknown = wanted([
      { name: "Молоко", place: null, amount },
      { name: "квас", place: null, amount }
    ])
    assert.isTrue(Result.isFailure(resolveReservations([milk], oneUnknown)))
  })
})
