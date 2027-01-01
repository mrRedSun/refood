import { describe, expect, it } from "@effect/vitest"
import { DateTime, Option } from "effect"
import {
  type CartProduct,
  HouseholdId,
  compareCartWithPlan,
  PantryItem,
  PantryItemId,
  PositiveQuantity,
  SilpoProductId,
  type ShoppingNeed,
  type Unit
} from "../src/index.ts"

// An invented week's needs, Pantry and cart.

const need = (name: string, quantity?: number, unit: Unit = "g"): ShoppingNeed => ({
  name,
  amount:
    quantity === undefined ? Option.none() : Option.some({ quantity: PositiveQuantity.make(quantity), unit })
})

let items = 0
const stocked = (name: string, quantity?: number, unit: "g" | "ml" | "piece" = "g"): PantryItem => {
  items += 1
  return PantryItem.make({
    id: PantryItemId.make(`00000000-0000-4000-8000-${String(items).padStart(12, "0")}`),
    householdId: HouseholdId.make("00000000-0000-4000-8000-000000000001"),
    name,
    place: "fridge",
    stock:
      quantity === undefined
        ? { _tag: "Staple", level: "onHand" }
        : { _tag: "Measured", amount: { quantity: PositiveQuantity.make(quantity), unit } },
    version: 1,
    createdAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
    updatedAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z")
  })
}

const id = (key: string) => SilpoProductId.make(key)

/** A pack of `grams`, or a weighed product when `grams` is "kg". */
const product = (key: string, title: string, quantity: number, grams: number | "kg" | "piece10"): CartProduct => ({
  productId: id(key),
  quantity,
  known: Option.some({
    title,
    unit: grams === "kg" ? "kg" : "pcs",
    size:
      grams === "kg"
        ? Option.none()
        : Option.some(grams === "piece10" ? { quantity: 10, unit: "piece" } : { quantity: grams, unit: "g" }),
    step: grams === "kg" ? Option.some(0.1) : Option.none()
  })
})

const compare = (
  needs: readonly ShoppingNeed[],
  pantry: readonly PantryItem[],
  cart: readonly CartProduct[],
  says: ReadonlyMap<SilpoProductId, string> = new Map()
) => compareCartWithPlan(needs, pantry, cart, says)

const only = (needs: readonly ShoppingNeed[], pantry: readonly PantryItem[], cart: readonly CartProduct[]) => {
  const { foods } = compare(needs, pantry, cart)
  expect(foods).toHaveLength(1)
  return foods[0]
}

const lowered = (productId: string, from: number, to: number) => ({ productId: id(productId), from, to })

describe("compareCartWithPlan", () => {
  it.each([
    {
      name: "takes out only what is over the plan less the Pantry",
      need: need("куряче філе", 1800),
      pantry: [stocked("куряче філе", 300)],
      cart: product("a", "Філе куряче охолоджене", 2.2, "kg"),
      verdict: { _tag: "Surplus", lower: [lowered("a", 2.2, 1.5)] }
    },
    {
      name: "keeps all when the Pantry leaves just what the cart holds",
      need: need("куряче філе", 1800),
      pantry: [stocked("куряче філе", 300)],
      cart: product("a", "Філе куряче охолоджене", 1.5, "kg"),
      verdict: { _tag: "Enough" }
    },
    {
      name: "takes out whole packs only, never going below the need",
      need: need("гречка", 500),
      pantry: [stocked("гречка", 200)],
      cart: product("a", "Гречка «Лан» 400г", 3, 400),
      verdict: { _tag: "Surplus", lower: [lowered("a", 3, 1)] }
    },
    {
      name: "takes out all of a food the Pantry covers",
      need: need("рис", 300),
      pantry: [stocked("рис", 1000)],
      cart: product("a", "Рис «Сезон» 900г", 1, 900),
      verdict: { _tag: "Surplus", lower: [lowered("a", 1, 0)] }
    },
    {
      name: "says by how much and how many packs a food is short",
      need: need("цибуля", 900),
      pantry: [],
      cart: product("a", "Цибуля ріпчаста 500г", 1, 500),
      verdict: {
        _tag: "Short",
        by: { quantity: 400, unit: "g" },
        add: { productId: id("a"), from: 1, to: 2 }
      }
    },
    {
      name: "counts pieces in a pack of ten",
      need: need("яйця", 24, "piece"),
      pantry: [stocked("яйця", 4, "piece")],
      cart: product("a", "Яйця курячі С1 10шт", 3, "piece10"),
      verdict: { _tag: "Surplus", lower: [lowered("a", 3, 2)] }
    },
    {
      name: "weighs what a Recipe counts",
      need: need("помідори", 4, "piece"),
      pantry: [],
      cart: product("a", "Томати рожеві", 0.6, "kg"),
      verdict: { _tag: "Surplus", lower: [lowered("a", 0.6, 0.5)] }
    }
  ])("$name", ({ cart, need: wanted, pantry, verdict }) => {
    expect(only([wanted], pantry, [cart])?.verdict).toStrictEqual(verdict)
  })

  it("takes a Pantry item without an amount as enough, and says the amount is unknown", () => {
    const food = only([need("борошно", 500)], [stocked("борошно")], [product("a", "Борошно пшеничне 1кг", 1, 1000)])
    expect(food?.amountUnknown).toBe(true)
    expect(food?.verdict).toStrictEqual({ _tag: "Surplus", lower: [lowered("a", 1, 0)] })
  })

  it("adds up a food named two ways, in the plan and in the cart", () => {
    const food = only(
      [need("йогурт грецький", 300), need("грецький йогурт натуральний", 200)],
      [],
      [product("a", "Йогурт грецький 10% 270г", 1, 270)]
    )
    expect(food?.need).toStrictEqual([{ quantity: 500, unit: "g" }])
    expect(food?.verdict).toMatchObject({ _tag: "Short", add: { to: 2 } })
  })

  it("does not take a food that only mentions another for it", () => {
    const comparison = compare(
      [need("молоко", 1000, "ml")],
      [],
      [product("a", "Шоколад з молоком 90г", 1, 90), product("b", "Молоко згущене 370г", 1, 370)]
    )
    expect(comparison.foods[0]?.verdict).toStrictEqual({ _tag: "Missing", buy: [{ quantity: 1000, unit: "ml" }] })
    expect(comparison.others.map((other) => other.productId)).toStrictEqual([id("a"), id("b")])
  })

  it("takes the caller's word for which food a product is, and for its not being one", () => {
    const comparison = compare(
      [need("гречка", 400), need("рис", 400)],
      [],
      [product("a", "Крупа ядриця 800г", 1, 800), product("b", "Рис для суші 500г", 1, 500)],
      new Map([
        [id("a"), "гречка"],
        [id("b"), ""]
      ])
    )
    expect(comparison.foods.map((food) => [food.food, food.verdict._tag])).toStrictEqual([
      ["гречка", "Enough"],
      ["рис", "Missing"]
    ])
  })

  it("names a food at home that is not in the cart, and a partial name as one to check", () => {
    const comparison = compare(
      [need("рис", 200), need("куряче філе", 500)],
      [stocked("рис", 500), stocked("куряче філе заморожене", 300)],
      []
    )
    expect(comparison.foods.map((food) => food.verdict._tag)).toStrictEqual(["AtHome", "Missing"])
    expect(Option.map(comparison.foods[1]?.maybeAtHome ?? Option.none(), (hint) => hint.name)).toStrictEqual(
      Option.some("куряче філе заморожене")
    )
  })

  it("keeps an unnamed line apart, and proposes nothing it cannot measure", () => {
    const comparison = compare(
      [need("маракуйя", 2, "piece")],
      [],
      [
        { productId: id("x"), quantity: 1, known: Option.none() },
        product("a", "Маракуйя 100г", 3, 100)
      ]
    )
    expect(comparison.unnamed.map((line) => line.productId)).toStrictEqual([id("x")])
    expect(comparison.foods[0]?.verdict).toStrictEqual({ _tag: "Unsure", buy: [{ quantity: 2, unit: "piece" }] })
  })
})
