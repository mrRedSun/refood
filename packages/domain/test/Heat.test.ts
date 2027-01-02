import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { Heat, inAirFryer } from "../src/index.ts"

/** `Heat` as the release before the air fryer had it. */
const EarlierHeat = Schema.TaggedUnion({
  Hob: { level: Schema.Literals(["low", "mediumLow", "medium", "mediumHigh", "high"]) },
  Oven: { celsius: Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 300 })) }
})

describe("the heat of a step", () => {
  it("knows an air fryer, and reads everything saved before it as it was", () => {
    const airFryer = Schema.decodeUnknownSync(Heat)({ _tag: "Oven", celsius: 200, appliance: "airFryer" })
    assert.isTrue(inAirFryer(airFryer))
    assert.isFalse(inAirFryer(Schema.decodeUnknownSync(Heat)({ _tag: "Oven", celsius: 200 })))
    assert.isFalse(inAirFryer(Schema.decodeUnknownSync(Heat)({ _tag: "Hob", level: "low" })))
    assert.isFalse(inAirFryer(undefined))
  })

  it("is read as an oven by the release before, rather than refused", () => {
    const saved = Schema.encodeSync(Heat)({ _tag: "Oven", celsius: 200, appliance: "airFryer" })
    assert.deepStrictEqual(Schema.decodeUnknownSync(EarlierHeat)(saved), { _tag: "Oven", celsius: 200 })
  })
})
