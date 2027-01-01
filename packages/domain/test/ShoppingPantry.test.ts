import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  boughtChanges,
  boughtProposals,
  coverFromPantry,
  editedLine,
  Ingredient,
  listFromPlan,
  matchNeed,
  PantryItem,
  PositiveQuantity,
  ShoppingListItem,
  ShoppingListItemId,
  ShoppingNeed,
  usedInCooking
} from "../src/index.ts"

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
const id = (index: number) => ShoppingListItemId.make(uuid(index))
const ids = Array.from({ length: 20 }, (_, index) => id(100 + index))

type Stock = { quantity: number; unit: "g" | "ml" | "piece" } | { level: "onHand" | "low" | "out" }

const stockOf = (stock: Stock) =>
  "level" in stock ? { _tag: "Staple", level: stock.level } : { _tag: "Measured", amount: stock }

const pantryItem = (index: number, name: string, stock: Stock) =>
  Schema.decodeUnknownSync(PantryItem)({
    id: uuid(500 + index),
    householdId: uuid(900),
    name,
    place: "fridge",
    stock: stockOf(stock),
    version: 3
  })

const grams = (quantity: number) => ({ quantity: PositiveQuantity.make(quantity), unit: "g" as const })
const need = (name: string, amount: { quantity: number; unit: string } | null) =>
  Schema.decodeUnknownSync(ShoppingNeed)({ name, amount })
const line = Schema.decodeUnknownSync(ShoppingListItem)

/** What a line asks to buy, and what it says about home. */
const said = (covered: {
  readonly amount: ShoppingNeed["amount"]
  readonly home?: { readonly _tag: string }
}): unknown => [Option.getOrNull(Option.map(covered.amount, ({ quantity }) => quantity)), covered.home?._tag ?? "none"]

describe("coverFromPantry", () => {
  it("asks for the rest of what is partly at home, and says how much is there", () => {
    const [covered] = coverFromPantry([need("Flour", grams(600))], [pantryItem(1, "flour", grams(200))])
    assert.deepStrictEqual(covered?.amount, Option.some(grams(400)))
    assert.deepStrictEqual(covered?.home, { _tag: "Part", atHome: grams(200) })
  })

  it("keeps the whole amount on a line that is fully at home", () => {
    const covered = coverFromPantry([need("Flour", grams(600))], [pantryItem(1, "Flour", grams(700))])
    assert.deepStrictEqual(covered.map(said), [[600, "Covered"]])
  })

  it("shares one item between the lines that need it", () => {
    const covered = coverFromPantry(
      [need("olive oil", grams(300)), need("oil olive", grams(300))],
      [pantryItem(1, "Olive oil", grams(400))]
    )
    assert.deepStrictEqual(covered.map(said), [
      [300, "Covered"],
      [200, "Part"]
    ])
  })

  it("adds up two items of one name", () => {
    const covered = coverFromPantry(
      [need("milk", { quantity: 900, unit: "ml" })],
      [pantryItem(1, "Milk", { quantity: 500, unit: "ml" }), pantryItem(2, "milk", { quantity: 500, unit: "ml" })]
    )
    assert.deepStrictEqual(covered.map(said), [[900, "Covered"]])
  })

  it("counts a staple on hand, and not one that is low or out", () => {
    const needs = [need("salt", grams(5)), need("pepper", null), need("sugar", grams(50))]
    const covered = coverFromPantry(needs, [
      pantryItem(1, "Salt", { level: "onHand" }),
      pantryItem(2, "Pepper", { level: "low" }),
      pantryItem(3, "Sugar", { level: "out" })
    ])
    assert.deepStrictEqual(covered.map(said), [
      [5, "Covered"],
      [null, "none"],
      [50, "none"]
    ])
  })

  it("covers a line without an amount by an item of the same name with any amount", () => {
    const covered = coverFromPantry([need("dill", null)], [pantryItem(1, "Dill", grams(1))])
    assert.deepStrictEqual(covered.map(said), [[null, "Covered"]])
  })

  it("only hints at what may be the same food, and hints at one item once", () => {
    const covered = coverFromPantry(
      [need("chicken fillet", grams(500)), need("turkey fillet", grams(500))],
      [pantryItem(1, "fillet", grams(500))]
    )
    assert.deepStrictEqual(covered.map(said), [
      [500, "Maybe"],
      [500, "none"]
    ])
    assert.deepStrictEqual(covered[0]?.home, {
      _tag: "Maybe",
      name: "fillet",
      amount: Option.some(grams(500)),
      accepted: false
    })
  })

  it("hints when the name fits but the measure does not", () => {
    const covered = coverFromPantry(
      [need("lemon", grams(100))],
      [pantryItem(1, "lemon", { quantity: 2, unit: "piece" })]
    )
    assert.deepStrictEqual(covered.map(said), [[100, "Maybe"]])
  })

  const Thousandths = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_000_000 }))
  const Fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0.001, maximum: 2000 }))

  it.prop(
    "what is at home plus what is bought is never less than what is needed, and home is not counted twice",
    {
      needs: Schema.Array(Fraction).check(Schema.isMinLength(1), Schema.isMaxLength(5)),
      held: Schema.Array(Thousandths).check(Schema.isMaxLength(3))
    },
    ({ needs, held }) => {
      // Names that merge nowhere and all match the same items.
      const names = ["a b c", "c b a", "b a c", "a c b", "c a b"]
      const asked = needs.map((quantity, index) => need(names[index] ?? "", grams(quantity)))
      const items = held.map((thousandths, index) => pantryItem(index, "b c a", grams(thousandths / 1000)))
      const covered = coverFromPantry(asked, items)
      const taken = covered.map((result, index) => {
        const needed = needs[index] ?? 0
        const toBuy = result.home?._tag === "Covered" ? 0 : Option.getOrThrow(result.amount).quantity
        const atHome =
          result.home?._tag === "Covered" ? needed : result.home?._tag === "Part" ? result.home.atHome.quantity : 0
        assert.isAtLeast(atHome + toBuy, needed - 1e-6)
        return atHome
      })
      const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
      assert.isAtMost(sum(taken), sum(held) / 1000 + 1e-6)
    }
  )
})

describe("matchNeed without an amount", () => {
  it("is clear for an item of the same name with any amount", () => {
    assert.strictEqual(matchNeed(need("dill", null), pantryItem(1, "Dill", grams(20))), "clear")
  })
})

describe("listFromPlan", () => {
  const flour = need("Flour", grams(600))
  const generate = (
    current: readonly ShoppingListItem[],
    needs: readonly ShoppingNeed[],
    pantry: readonly PantryItem[]
  ) => listFromPlan(current, needs, pantry, ids)
  const held = (quantity: number) => [pantryItem(1, "Flour", grams(quantity))]
  const only = (items: readonly ShoppingListItem[]) => Option.getOrThrow(Option.fromNullishOr(items[0]))
  const tick = (items: readonly ShoppingListItem[], checked: boolean) => [{ ...only(items), checked }]

  it("ticks what is at home", () => {
    assert.isTrue(only(generate([], [flour], held(600))).checked)
    assert.isFalse(only(generate([], [flour], held(200))).checked)
  })

  it("keeps a Member's tick and untick while the need and home stay as they were", () => {
    const covered = generate([], [flour], held(900))
    assert.isFalse(only(generate(tick(covered, false), [flour], held(800))).checked)
    const partly = generate([], [flour], held(200))
    assert.isTrue(only(generate(tick(partly, true), [flour], held(200))).checked)
  })

  it("unticks a line that was only at home once home no longer covers it", () => {
    const covered = generate([], [flour], held(600))
    const next = only(generate(covered, [flour], held(100)))
    assert.deepStrictEqual([next.checked, said(next)], [false, [500, "Part"]])
  })

  it("keeps a bought line ticked when less is to buy, and unticks it when more is", () => {
    const bought = tick(generate([], [flour], held(200)), true)
    assert.isTrue(only(generate(bought, [flour], held(300))).checked)
    assert.isFalse(only(generate(bought, [flour], held(100))).checked)
  })

  it("keeps the mark of a line that went into the Pantry while it stays covered", () => {
    const bought = generate([], [flour], held(200))
    const added = [{ ...only(bought), checked: true, addedToPantry: true as const }]
    const covered = only(generate(added, [flour], held(600)))
    assert.deepStrictEqual([covered.checked, covered.addedToPantry], [true, true])
    // What was bought is now part of what is at home, so any further need is to buy again.
    const more = only(generate(added, [need("Flour", grams(800))], held(600)))
    assert.deepStrictEqual([more.checked, more.addedToPantry, said(more)], [false, undefined, [200, "Part"]])
  })

  it("leaves Members' lines as they are, and counts nothing for the plan lines they cover", () => {
    const own = line({ id: id(1), name: "flour", amount: grams(50), checked: false, source: "member" })
    const merged = generate([own], [flour, need("flour.", grams(100))], held(100))
    assert.deepStrictEqual(merged.map(said), [
      [100, "Covered"],
      [50, "none"]
    ])
    assert.deepStrictEqual(merged.at(-1), own)
  })

  it("opens a list saved before lines knew about the Pantry", () => {
    const old = line({ id: id(1), name: "Flour", amount: grams(600), checked: true, source: "plan" })
    assert.deepStrictEqual(generate([old], [flour], []), [old])
    // Ticked before: it stays ticked, with less to buy, and starts saying what is at home.
    const next = only(generate([old], [flour], held(200)))
    assert.deepStrictEqual([next.id, next.checked, said(next)], [id(1), true, [400, "Part"]])
  })
})

describe("editedLine", () => {
  const covered = line({
    id: id(1),
    name: "Flour",
    amount: grams(600),
    checked: true,
    source: "plan",
    home: { _tag: "Covered" }
  })

  it("counts a covered line as bought once a Member has unticked it and ticked it again", () => {
    const unticked = editedLine(covered, { ...covered, checked: false })
    assert.deepStrictEqual(unticked.home, { _tag: "Covered", declined: true })
    assert.deepStrictEqual(boughtProposals([unticked], []), [])
    const bought = editedLine(unticked, { ...unticked, checked: true })
    assert.strictEqual(boughtProposals([bought], []).length, 1)
  })

  it("drops what it knew of home once the line is another thing to buy", () => {
    const added = { ...covered, addedToPantry: true as const }
    const renamed = editedLine(added, { ...added, name: "Rye flour", source: "member" })
    assert.deepStrictEqual([renamed.home, renamed.addedToPantry], [undefined, undefined])
    assert.deepStrictEqual(editedLine(added, added), added)
  })
})

describe("boughtProposals", () => {
  const items = [
    line({ id: id(1), name: "Milk", amount: { quantity: 1, unit: "l" }, checked: true, source: "member" }),
    line({ id: id(2), name: "Salt", amount: null, checked: true, source: "plan" }),
    line({ id: id(3), name: "Eggs", amount: { quantity: 6, unit: "piece" }, checked: false, source: "plan" }),
    line({
      id: id(4),
      name: "Flour",
      amount: grams(600),
      checked: true,
      source: "plan",
      home: { _tag: "Covered" }
    }),
    line({ id: id(5), name: "Rice", amount: grams(200), checked: true, source: "plan", addedToPantry: true })
  ]

  it("offers only what was bought and has not gone in yet", () => {
    assert.deepStrictEqual(
      boughtProposals(items, []).map(({ itemId, stock, place }): unknown => [itemId, stock, place]),
      [
        [id(1), { _tag: "Measured", amount: { quantity: 1000, unit: "ml" } }, "pantry"],
        [id(2), { _tag: "Staple", level: "onHand" }, "spices"]
      ]
    )
  })

  it("names the place of the item it will go into, and sets a staple on hand", () => {
    const pantry = [pantryItem(1, "milk", { quantity: 200, unit: "ml" }), pantryItem(2, "Salt", { level: "out" })]
    assert.deepStrictEqual(
      boughtProposals(items, pantry).map(({ place, joins }) => [place, joins]),
      [
        ["fridge", true],
        ["fridge", true]
      ]
    )
  })
})

describe("boughtChanges", () => {
  const milk = pantryItem(1, "milk", { quantity: 200, unit: "ml" })
  const choice = {
    name: "Milk",
    stock: { _tag: "Measured" as const, amount: { quantity: PositiveQuantity.make(1), unit: "l" as const } },
    place: "freezer" as const
  }

  it("moves an item only when the Member chose another place for it", () => {
    assert.deepStrictEqual(
      boughtChanges([choice], [milk]).map((change) => change._tag),
      ["Add"]
    )
    assert.deepStrictEqual(
      boughtChanges([{ ...choice, stock: { _tag: "Staple", level: "onHand" }, move: true }], [milk]).map(
        (change) => change._tag
      ),
      ["Add"]
    )
    const moved = boughtChanges([{ ...choice, move: true }], [milk])
    assert.deepStrictEqual(
      moved.map((change) => change._tag),
      ["Set", "Add"]
    )
  })
})

describe("usedInCooking", () => {
  const ingredient = (name: string, amount: { quantity: number; unit: string } | null) =>
    Schema.decodeUnknownSync(Ingredient)({ name, amount, confidence: null, grams: null, nutrition: null })
  const rows = (ingredients: readonly Ingredient[], pantry: readonly PantryItem[]) =>
    usedInCooking(ingredients, pantry).map((row): unknown => [row.item.name, row.match, Option.getOrNull(row.quantity)])

  it("takes what the Recipe takes from clear matches, and lists the unsure ones", () => {
    const pantry = [
      pantryItem(1, "Flour", grams(900)),
      pantryItem(2, "fillet", grams(500)),
      pantryItem(3, "Salt", { level: "onHand" }),
      pantryItem(4, "lemon", { quantity: 2, unit: "piece" })
    ]
    assert.deepStrictEqual(
      rows(
        [
          ingredient("flour", grams(400)),
          ingredient("chicken fillet", grams(300)),
          ingredient("salt", grams(5)),
          ingredient("lemon", grams(50))
        ],
        pantry
      ),
      [
        ["Flour", "clear", 400],
        ["fillet", "maybe", 300],
        ["lemon", "maybe", null]
      ]
    )
  })

  it("takes the rest from the next item of the same food", () => {
    const pantry = [pantryItem(1, "flour", grams(100)), pantryItem(2, "Flour", grams(100))]
    assert.deepStrictEqual(rows([ingredient("flour", grams(300))], pantry), [
      ["flour", "clear", 100],
      ["Flour", "clear", 200]
    ])
  })

  it("offers nothing without a clear match", () => {
    assert.deepStrictEqual(rows([ingredient("chicken fillet", grams(300))], [pantryItem(1, "fillet", grams(500))]), [])
    assert.deepStrictEqual(rows([ingredient("flour", grams(300))], []), [])
  })
})
