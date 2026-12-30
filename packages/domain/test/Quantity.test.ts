import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Amount, convert, dimensionOf, PositiveQuantity, toBase, Unit } from "../src/index.ts"

const amount = (quantity: number, unit: Unit): Amount => ({ quantity: PositiveQuantity.make(quantity), unit })

describe("Amount", () => {
  it.effect("rejects zero, negative and non-finite quantities", () =>
    Effect.gen(function* () {
      for (const quantity of [0, -1, Number.POSITIVE_INFINITY, Number.NaN]) {
        const error = yield* Effect.flip(Schema.decodeUnknownEffect(Amount)({ quantity, unit: "g" }))
        assert.strictEqual(error._tag, "SchemaError")
      }
    })
  )

  it.effect("rejects a unit it does not know", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Schema.decodeUnknownEffect(Amount)({ quantity: 1, unit: "oz" }))
      assert.strictEqual(error._tag, "SchemaError")
    })
  )
})

describe("convert", () => {
  it("converts kitchen measures at metric values", () => {
    assert.deepStrictEqual(convert(amount(2, "tbsp"), "ml"), Option.some(amount(30, "ml")))
    assert.deepStrictEqual(convert(amount(1, "cup"), "ml"), Option.some(amount(250, "ml")))
    assert.deepStrictEqual(convert(amount(1, "glass"), "ml"), Option.some(amount(200, "ml")))
    assert.deepStrictEqual(convert(amount(1500, "g"), "kg"), Option.some(amount(1.5, "kg")))
  })

  it("refuses to convert between dimensions", () => {
    assert.isTrue(Option.isNone(convert(amount(100, "g"), "ml")))
    assert.isTrue(Option.isNone(convert(amount(2, "piece"), "g")))
  })

  it.prop("keeps the dimension and converts back to the same quantity", [Amount, Unit], ([value, to]) => {
    const converted = convert(value, to)
    if (Option.isNone(converted)) {
      return dimensionOf(value.unit) !== dimensionOf(to)
    }
    const back = convert(converted.value, value.unit)
    return (
      dimensionOf(converted.value.unit) === dimensionOf(value.unit) &&
      Option.isSome(back) &&
      Math.abs(back.value.quantity - value.quantity) <= Math.abs(value.quantity) * 1e-9
    )
  })
})

describe("toBase", () => {
  it("uses grams, millilitres and pieces", () => {
    assert.deepStrictEqual(toBase(amount(0.5, "kg")), amount(500, "g"))
    assert.deepStrictEqual(toBase(amount(1, "l")), amount(1000, "ml"))
    assert.deepStrictEqual(toBase(amount(3, "piece")), amount(3, "piece"))
  })
})
