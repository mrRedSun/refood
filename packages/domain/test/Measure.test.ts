import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Amount, Ingredient, inKitchenUnits, toKitchenAmount } from "../src/index.ts"

const amount = (quantity: number, unit: string) => Schema.decodeUnknownSync(Amount)({ quantity, unit })

const converted = (quantity: number, unit: string, name: string) =>
  Option.getOrNull(Option.map(toKitchenAmount(amount(quantity, unit), name), (a) => [Number(a.quantity), a.unit]))

const ingredient = (name: string, quantity: number, unit: string, confidence: unknown = null) =>
  Schema.decodeUnknownSync(Ingredient)({
    name,
    amount: { quantity, unit },
    confidence,
    grams: null,
    nutrition: null
  })

describe("toKitchenAmount", () => {
  it("leaves pieces, grams and millilitres alone", () => {
    assert.deepStrictEqual(converted(2, "piece", "eggs"), [2, "piece"])
    assert.deepStrictEqual(converted(200, "g", "milk"), [200, "g"])
    assert.deepStrictEqual(converted(5, "ml", "salt"), [5, "ml"])
  })

  it("turns kilograms and litres into grams and millilitres", () => {
    assert.deepStrictEqual(converted(1.5, "kg", "potatoes"), [1500, "g"])
    assert.deepStrictEqual(converted(1, "l", "бульйон"), [1000, "ml"])
  })

  it("weighs spoons and cups of solids by their density, and measures liquids in ml", () => {
    assert.deepStrictEqual(converted(1, "cup", "all-purpose flour"), [133, "g"])
    assert.deepStrictEqual(converted(1, "cup", "пшеничне борошно"), [133, "g"])
    assert.deepStrictEqual(converted(2, "tbsp", "sugar"), [26, "g"])
    assert.deepStrictEqual(converted(1, "tsp", "сіль"), [6, "g"])
    assert.deepStrictEqual(converted(1, "cup", "milk"), [250, "ml"])
    assert.deepStrictEqual(converted(2, "tbsp", "олія"), [30, "ml"])
    assert.deepStrictEqual(converted(1, "tbsp", "вершкове масло"), [14, "g"])
    assert.deepStrictEqual(converted(1, "cup", "sour cream"), [250, "g"])
    assert.deepStrictEqual(converted(1, "glass", "вершки"), [200, "ml"])
  })

  it("converts nothing it has no density for", () => {
    assert.deepStrictEqual(converted(1, "cup", "frozen vegetables"), null)
  })
})

describe("inKitchenUnits", () => {
  it("marks a converted measure as estimated and keeps the source's words", () => {
    const flour = inKitchenUnits(ingredient("flour", 1, "cup"))
    assert.deepStrictEqual(flour.amount, Option.some(amount(133, "g")))
    assert.strictEqual(flour.asWritten, "1 cup")
    assert.strictEqual(Option.getOrUndefined(flour.confidence)?._tag, "Estimated")
  })

  it("keeps the confidence of an exact metric conversion", () => {
    const potatoes = inKitchenUnits(ingredient("potatoes", 1, "kg"))
    assert.deepStrictEqual(potatoes.amount, Option.some(amount(1000, "g")))
    assert.strictEqual(potatoes.asWritten, "1 kg")
    assert.isTrue(Option.isNone(potatoes.confidence))
  })

  it("keeps an amount it cannot convert", () => {
    const vegetables = ingredient("frozen vegetables", 1, "cup")
    assert.strictEqual(inKitchenUnits(vegetables), vegetables)
  })
})
