import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  AggregateVersion,
  comparePantry,
  decidePhotoApply,
  meaningOf,
  mergeProposals,
  mergeSeenFoods,
  PantryAmount,
  type PantryChange,
  PantryItem,
  type PantryPhotoApplyRequest,
  PantryPhotoProposal,
  pantryPhotoChanges,
  type PantryPlace,
  type PantryWrite,
  pantryStockText,
  type PhotoComparison,
  type PhotoMeaning,
  planPantry,
  type ReviewedFood,
  SeenFood
} from "../src/index.ts"

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`

type Stock = `${number} ${"g" | "ml" | "piece"}` | "onHand" | "low" | "out"

const amountOf = (text: string) => {
  const [quantity, unit] = text.split(" ")
  return { quantity: Number(quantity), unit }
}

const item = (index: number, name: string, stock: Stock, place: PantryPlace = "fridge") =>
  Schema.decodeUnknownSync(PantryItem)({
    id: uuid(index),
    householdId: uuid(900),
    name,
    place,
    stock:
      stock === "onHand" || stock === "low" || stock === "out"
        ? { _tag: "Staple", level: stock }
        : { _tag: "Measured", amount: amountOf(stock) },
    version: 2
  })

const seenAmount = (text: string | null) =>
  text === null ? Option.none() : Option.some(Schema.decodeUnknownSync(PantryAmount)(amountOf(text)))

const food = (name: string, amount: string | null, place: PantryPlace = "fridge", moved = false): ReviewedFood => ({
  name,
  amount: seenAmount(amount),
  place,
  moved
})

const saw = (name: string, amount: string | null, place: PantryPlace = "fridge", sure = true): SeenFood => ({
  name,
  amount: seenAmount(amount),
  place,
  sure
})

/** A comparison in few words: each line's kind, with before and after. */
const said = ({ lines, notSeen }: PhotoComparison) => ({
  lines: lines.map((line) => {
    switch (line._tag) {
      case "New":
        return `new ${pantryStockText(line.stock)} in ${line.place}${Option.match(line.otherwise, {
          onNone: () => "",
          onSome: (other) => `, also ${pantryStockText(other.stock)}`
        })}`
      case "Changed":
        return `changed ${pantryStockText(line.item.stock)} ${line.item.place} to ${pantryStockText(line.stock)} ${line.place}`
      case "Same":
        return `same ${line.item.name}`
    }
  }),
  notSeen: notSeen.map(({ name }) => name)
})

interface Case {
  readonly says: string
  readonly items: readonly PantryItem[]
  readonly foods: readonly ReviewedFood[]
  readonly meaning: PhotoMeaning
  readonly places?: readonly PantryPlace[]
  readonly lines: readonly string[]
  readonly notSeen?: readonly string[]
}

const cases: readonly Case[] = [
  {
    says: "lists food the Pantry has not got as new",
    items: [],
    foods: [food("Milk", "1000 ml")],
    meaning: "replace",
    lines: ["new 1000 ml in fridge"]
  },
  {
    says: "keeps new food without an amount as food without one",
    items: [],
    foods: [food("Lettuce", null)],
    meaning: "add",
    lines: ["new onHand in fridge"]
  },
  {
    says: "replaces an amount with what the fridge shows",
    items: [item(1, "Milk", "1000 ml")],
    foods: [food("Milk", "500 ml")],
    meaning: "replace",
    lines: ["changed 1000 ml fridge to 500 ml fridge"]
  },
  {
    says: "adds what was bought to what there is",
    items: [item(1, "Milk", "1000 ml")],
    foods: [food("Milk", "500 ml")],
    meaning: "add",
    lines: ["changed 1000 ml fridge to 1500 ml fridge"]
  },
  {
    says: "finds food under another form of its name",
    items: [item(1, "Tomatoes", "3 piece"), item(2, "Помідори чері", "200 g")],
    foods: [food("tomato", "3 piece"), food("помідор чері", "200 g")],
    meaning: "replace",
    lines: ["same Tomatoes", "same Помідори чері"]
  },
  {
    says: "takes another unit from a photo of what there is",
    items: [item(1, "Apples", "4 piece")],
    foods: [food("Apples", "800 g")],
    meaning: "replace",
    lines: ["changed 4 piece fridge to 800 g fridge"]
  },
  {
    says: "lists bought food in another unit apart, and says what is listed",
    items: [item(1, "Apples", "4 piece")],
    foods: [food("Apples", "800 g")],
    meaning: "add",
    lines: ["new 800 g in fridge, also 4 piece"]
  },
  {
    says: "leaves a measured item alone when no amount was seen",
    items: [item(1, "Butter", "200 g")],
    foods: [food("Butter", null)],
    meaning: "add",
    lines: ["same Butter"]
  },
  {
    says: "keeps a staple a staple, whatever amount was seen",
    items: [item(1, "Oil", "onHand", "pantry")],
    foods: [food("Oil", "900 ml", "pantry")],
    meaning: "replace",
    lines: ["same Oil"]
  },
  {
    says: "marks a staple that is seen again as there",
    items: [item(1, "Salt", "out", "spices"), item(2, "Rice", "low", "pantry")],
    foods: [food("Salt", null, "spices"), food("Rice", null, "pantry")],
    meaning: "replace",
    lines: ["changed out spices to onHand spices", "same Rice"]
  },
  {
    says: "refills a staple that runs low once it is bought",
    items: [item(1, "Rice", "low", "pantry")],
    foods: [food("Rice", null, "pantry")],
    meaning: "add",
    lines: ["changed low pantry to onHand pantry"]
  },
  {
    says: "leaves food where it is listed, unless the Member moves it",
    items: [item(1, "Bread", "1 piece", "pantry"), item(2, "Peas", "400 g", "fridge")],
    foods: [food("Bread", "1 piece", "fridge"), food("Peas", "400 g", "freezer", true)],
    meaning: "replace",
    lines: ["same Bread", "changed 400 g fridge to 400 g freezer"]
  },
  {
    says: "matches each food to the item of its own place",
    items: [item(1, "Chicken", "300 g", "freezer"), item(2, "Chicken", "500 g", "fridge")],
    foods: [food("Chicken", "450 g", "fridge")],
    meaning: "replace",
    places: ["fridge"],
    lines: ["changed 500 g fridge to 450 g fridge"]
  },
  {
    says: "lists what a photo of one place did not show, of that place only",
    items: [
      item(1, "Milk", "1000 ml"),
      item(2, "Cheese", "200 g"),
      item(3, "Peas", "400 g", "freezer"),
      item(4, "Mustard", "out")
    ],
    foods: [food("Milk", "1000 ml")],
    meaning: "replace",
    places: ["fridge"],
    lines: ["same Milk"],
    notSeen: ["Cheese"]
  },
  {
    says: "says nothing is missing after shopping",
    items: [item(1, "Cheese", "200 g")],
    foods: [food("Milk", "1000 ml")],
    meaning: "add",
    places: ["fridge"],
    lines: ["new 1000 ml in fridge"]
  }
]

describe("comparePantry", () => {
  for (const one of cases) {
    it(one.says, () => {
      assert.deepStrictEqual(said(comparePantry(one.items, one.foods, one.meaning, one.places ?? [])), {
        lines: [...one.lines],
        notSeen: [...(one.notSeen ?? [])]
      })
    })
  }

  it("reads what is at home as replacing, and bought food as added", () => {
    assert.deepStrictEqual((["home", "groceries", "receipt"] as const).map(meaningOf), ["replace", "add", "add"])
  })
})

describe("mergeSeenFoods", () => {
  it("counts the same food of two photos once, with the larger amount", () => {
    assert.deepStrictEqual(
      mergeSeenFoods([
        saw("Eggs", "4 piece", "fridge", false),
        saw("egg", "6 piece"),
        saw("Milk", null),
        saw("Milk", "500 ml")
      ]),
      [saw("Eggs", "6 piece"), saw("Milk", "500 ml")]
    )
  })

  it("keeps one food apart in two places", () => {
    const foods = [saw("Chicken", "300 g", "fridge"), saw("Chicken", "900 g", "freezer")]
    assert.deepStrictEqual(mergeSeenFoods(foods), foods)
  })

  it("joins the proposals of one message", () => {
    const merged = mergeProposals(
      { shows: "home", places: ["freezer"], foods: [saw("Peas", "400 g", "freezer")] },
      { shows: "home", places: ["fridge"], foods: [saw("Milk", "1000 ml")] }
    )
    assert.deepStrictEqual(merged.places, ["fridge", "freezer"])
    assert.strictEqual(merged.foods.length, 2)
  })
})

describe("PantryPhotoProposal", () => {
  const decode = Schema.decodeUnknownOption(PantryPhotoProposal)
  const proposal = (amount: unknown) => ({
    shows: "home",
    places: ["fridge"],
    foods: [{ name: "Milk", amount, place: "fridge", sure: true }]
  })

  it("has no way to remove food or to say there is none of it", () => {
    assert.isTrue(Option.isSome(decode(proposal(null))))
    assert.isTrue(Option.isNone(decode(proposal({ quantity: 0, unit: "g" }))))
    assert.isTrue(Option.isNone(decode(proposal({ quantity: -1, unit: "g" }))))
    // Keys a photo's text might ask for are dropped.
    assert.deepStrictEqual(
      Object.keys(
        Schema.decodeUnknownSync(SeenFood)({ ...proposal(null).foods[0], remove: true, level: "out" })
      ).sort(),
      ["amount", "name", "place", "sure"]
    )
  })
})

const everything = (comparison: PhotoComparison) => ({
  ticked: new Set(comparison.lines.keys()),
  gone: new Set(comparison.notSeen.map(({ id }) => id))
})

const planned = (items: readonly PantryItem[], changes: readonly PantryChange[]): readonly string[] =>
  Result.getOrThrow(planPantry(items, changes)).map((write: PantryWrite) => {
    switch (write._tag) {
      case "Create":
        return `create ${write.fields.name} ${pantryStockText(write.fields.stock)} ${write.fields.place}`
      case "Update":
        return `update ${write.fields.name} ${pantryStockText(write.fields.stock)} ${write.fields.place}`
      case "Remove":
        return `remove ${write.before.name}`
    }
  })

describe("pantryPhotoChanges", () => {
  const items = [item(1, "Milk", "1000 ml"), item(2, "Cheese", "200 g"), item(3, "Salt", "onHand", "fridge")]
  const foods = [food("Milk", "500 ml"), food("Eggs", "6 piece")]
  const comparison = comparePantry(items, foods, "replace", ["fridge"])

  it("writes nothing that is not ticked, and removes nothing that is not marked gone", () => {
    assert.deepStrictEqual(pantryPhotoChanges(comparison, foods, { ticked: new Set(), gone: new Set() }), [])
    assert.deepStrictEqual(planned(items, pantryPhotoChanges(comparison, foods, everything(comparison))), [
      "update Milk 500 ml fridge",
      "create Eggs 6 piece fridge",
      "remove Cheese",
      "update Salt out fridge"
    ])
  })

  it("makes an item where the card says new, even beside one of that name", () => {
    const there = [item(1, "Butter", "200 g")]
    const both = [food("Butter", "200 g"), food("Butter", "200 g", "freezer")]
    const compared = comparePantry(there, both, "add", [])
    assert.deepStrictEqual(planned(there, pantryPhotoChanges(compared, both, everything(compared))), [
      "update Butter 400 g fridge",
      "create Butter 200 g freezer"
    ])
  })

  const request = (expected: readonly PantryChange[]): PantryPhotoApplyRequest => ({
    meaning: "replace",
    foods: foods.map((one) => ({ ...one, ticked: true })),
    gone: [],
    expected
  })
  const shown = pantryPhotoChanges(comparison, foods, { ticked: new Set([0, 1]), gone: new Set() })

  it("writes what the Member was shown", () => {
    assert.deepStrictEqual(decidePhotoApply(items, ["fridge"], request(shown)), { _tag: "Write", changes: shown })
  })

  it("writes nothing when the Pantry changed since", () => {
    // The milk was edited meanwhile, or the eggs were listed: the card would now write something else.
    const edited = items.map((one, index) => (index === 0 ? { ...one, version: AggregateVersion.make(3) } : one))
    assert.strictEqual(decidePhotoApply(edited, ["fridge"], request(shown))._tag, "Stale")
    const eggs = [...items, item(4, "Eggs", "2 piece")]
    assert.strictEqual(decidePhotoApply(eggs, ["fridge"], request(shown))._tag, "Stale")
  })
})

describe("food made at home in a photo", () => {
  const made = Schema.decodeUnknownSync(PantryItem)({
    id: uuid(1),
    householdId: uuid(900),
    name: "Томатний соус",
    place: "freezer",
    stock: { _tag: "Measured", amount: { quantity: 500, unit: "ml" } },
    version: 2,
    homeMade: {
      description: null,
      madeOn: null,
      bestBefore: null,
      howToUse: null,
      recipeId: null,
      origin: "member"
    }
  })
  const seen = [food("томатний соус", "300 ml", "fridge")]

  it("keeps bought food apart from it", () => {
    assert.deepStrictEqual(said(comparePantry([made], seen, "add", [])).lines, ["new 300 ml in fridge"])
  })

  it("is the same food when the photo shows what is at home", () => {
    assert.deepStrictEqual(said(comparePantry([made], seen, "replace", ["fridge"])).lines, [
      "changed 500 ml freezer to 300 ml freezer"
    ])
  })
})
