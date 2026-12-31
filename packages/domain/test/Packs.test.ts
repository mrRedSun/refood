import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { type Amount, cartQuantity, packSize, PositiveQuantity, type Unit } from "../src/index.ts"

const amount = (quantity: number, unit: Unit): Option.Option<Amount> =>
  Option.some({ quantity: PositiveQuantity.make(quantity), unit })

const pack = (displayRatio: string) => ({ weighted: false, step: 1, stock: 100, displayRatio })
/** A weighed product: `displayRatio` is only how its price is shown. */
const weighed = (step: number, stock = 50) => ({ weighted: true, step, stock, displayRatio: "100г" })

describe("packSize", () => {
  it("reads the labels Silpo writes", () => {
    const read = (label: string) => Option.getOrNull(packSize(label))
    assert.deepStrictEqual(read("500г"), { quantity: 500, unit: "g" })
    assert.deepStrictEqual(read("1кг"), { quantity: 1000, unit: "g" })
    assert.deepStrictEqual(read("1,8л"), { quantity: 1800, unit: "ml" })
    assert.deepStrictEqual(read("0,5 л"), { quantity: 500, unit: "ml" })
    assert.deepStrictEqual(read("850мл"), { quantity: 850, unit: "ml" })
    assert.deepStrictEqual(read("5*80г"), { quantity: 400, unit: "g" })
    assert.deepStrictEqual(read("60+15г"), { quantity: 75, unit: "g" })
    assert.deepStrictEqual(read("59,2г"), { quantity: 59.2, unit: "g" })
    assert.deepStrictEqual(read("10шт"), { quantity: 10, unit: "piece" })
    assert.deepStrictEqual(read("шт"), { quantity: 1, unit: "piece" })
  })

  it("answers none for what it cannot read", () => {
    for (const label of ["", "kg", "г", "0г", "великий", "10 см", "500г або 1кг"]) {
      assert.isTrue(Option.isNone(packSize(label)), label)
    }
  })
})

describe("cartQuantity", () => {
  it("takes enough packs for the amount", () => {
    assert.strictEqual(cartQuantity([amount(150, "g")], pack("100г")), 2)
    assert.strictEqual(cartQuantity([amount(100, "g")], pack("100г")), 1)
    assert.strictEqual(cartQuantity([amount(1, "l")], pack("0,5л")), 2)
    assert.strictEqual(cartQuantity([amount(2, "piece")], pack("10шт")), 1)
    assert.strictEqual(cartQuantity([amount(12, "piece")], pack("10шт")), 2)
    assert.strictEqual(cartQuantity([amount(2, "piece")], pack("шт")), 2)
  })

  it("weighs what is counted and sold in packs or by weight", () => {
    assert.strictEqual(cartQuantity([amount(2, "piece")], weighed(0.2), 100), 0.2)
    assert.strictEqual(cartQuantity([amount(3, "piece")], weighed(0.2), 100), 0.4)
    assert.strictEqual(cartQuantity([amount(3, "piece")], pack("220г"), 100), 2)
    assert.strictEqual(cartQuantity([amount(120, "g")], pack("10шт"), 60), 1)
    assert.strictEqual(cartQuantity([amount(400, "g")], weighed(1)), 1)
    assert.strictEqual(cartQuantity([amount(400, "g")], weighed(0.55)), 0.55)
  })

  it("leaves out a last step that would be mostly unused", () => {
    assert.strictEqual(cartQuantity([amount(600, "g")], weighed(0.55)), 0.55)
    assert.strictEqual(cartQuantity([amount(515, "ml")], pack("0,5л")), 1)
    assert.strictEqual(cartQuantity([amount(600, "ml")], pack("0,5л")), 2)
    // Exactly nine tenths is enough.
    assert.strictEqual(cartQuantity([amount(1000, "g")], pack("900г")), 1)
    assert.strictEqual(cartQuantity([amount(100, "g")], weighed(0.55)), 0.55)
    assert.strictEqual(cartQuantity([amount(500, "ml"), amount(15, "ml")], pack("0,5л")), 1)
    assert.strictEqual(cartQuantity([amount(300, "g"), amount(300, "g")], weighed(0.55)), 0.55)
    assert.strictEqual(cartQuantity([amount(11, "piece")], pack("10шт")), 1)
  })

  it("keeps a step that would be used, even within a tenth of the need", () => {
    assert.strictEqual(cartQuantity([amount(10, "piece")], pack("шт")), 10)
    assert.strictEqual(cartQuantity([amount(2, "kg")], weighed(0.1)), 2)
    assert.strictEqual(cartQuantity([amount(1, "kg")], pack("100г")), 10)
    // Half a step short is not mostly unused.
    assert.strictEqual(cartQuantity([amount(5500, "g")], pack("1кг")), 6)
  })

  it("adds up the lines of one product before rounding", () => {
    assert.strictEqual(cartQuantity([amount(200, "ml"), amount(15, "ml")], pack("0,5л")), 1)
    assert.strictEqual(cartQuantity([amount(400, "ml"), amount(200, "ml")], pack("0,5л")), 2)
    assert.strictEqual(cartQuantity([amount(300, "g"), amount(300, "g")], weighed(0.5)), 1)
  })

  it("takes a piece to weigh 100 g when none is known, so ten are not one step", () => {
    assert.strictEqual(cartQuantity([amount(10, "piece")], weighed(0.2)), 1)
    assert.strictEqual(cartQuantity([amount(1, "piece")], weighed(0.2)), 0.2)
    assert.strictEqual(cartQuantity([amount(10, "piece")], pack("500г")), 2)
    assert.strictEqual(cartQuantity([amount(10, "piece")], pack("10шт")), 1)
  })

  it("takes one step when nothing can be compared, and never more than the stock", () => {
    assert.strictEqual(cartQuantity([Option.none()], pack("500г")), 1)
    assert.strictEqual(cartQuantity([amount(300, "g")], pack("10шт")), 1)
    assert.strictEqual(cartQuantity([amount(5, "kg")], weighed(0.5, 1.2)), 1)
    assert.strictEqual(cartQuantity([amount(5, "kg")], { ...pack("1кг"), stock: 3 }), 3)
  })

  const Grams = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
  const Size = Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 5000 }))

  const Steps = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
  const StepGrams = Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 1000 }))

  it.prop("takes exactly the steps of a need that is a whole number of them", [Steps, StepGrams], ([steps, grams]) => {
    const need = [amount(steps * grams, "g")]
    const weight = cartQuantity(need, { weighted: true, step: grams / 1000 })
    const packs = cartQuantity(need, { displayRatio: `${String(grams)}г` })
    return weight === Number(((steps * grams) / 1000).toFixed(3)) && packs === steps
  })

  it.prop("covers nine tenths of the amount, and never a whole pack too many", [Grams, Size], ([needed, size]) => {
    const packs = cartQuantity([amount(needed, "g")], { displayRatio: `${String(size)}г` })
    const enough = packs * size * 10 >= needed * 9 || packs === 1000
    return Number.isInteger(packs) && packs >= 1 && enough && (packs - 1) * size < needed
  })
})
