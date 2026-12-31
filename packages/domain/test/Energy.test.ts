import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { BodyProfile, estimateEnergy } from "../src/index.ts"

const adult: BodyProfile = {
  sex: "female",
  ageYears: 30,
  weightKg: 60,
  heightCm: 165,
  activity: "moderate"
}

describe("estimateEnergy", () => {
  it("applies Mifflin-St Jeor and the activity factor", () => {
    const estimate = estimateEnergy(true, Option.some(adult))
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      // 10 × 60 + 6.25 × 165 − 5 × 30 − 161
      assert.approximately(estimate.restingKcal, 1320.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1320.25 * 1.55, 1e-9)
    }
  })

  it("adds 5 instead of subtracting 161 for men", () => {
    const estimate = estimateEnergy(true, Option.some({ ...adult, sex: "male", activity: "sedentary" }))
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      assert.approximately(estimate.restingKcal, 1486.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1486.25 * 1.2, 1e-9)
    }
  })

  it("gives no estimate to a Member who has not opted in, lacks data or is under 18", () => {
    assert.deepStrictEqual(estimateEnergy(false, Option.some(adult)), { _tag: "NotEstimated", reason: "notOptedIn" })
    assert.deepStrictEqual(estimateEnergy(true, Option.none()), { _tag: "NotEstimated", reason: "missingData" })
    assert.deepStrictEqual(estimateEnergy(true, Option.some({ ...adult, ageYears: 15 })), {
      _tag: "NotEstimated",
      reason: "underage"
    })
  })

  it("rejects body values outside adult ranges", () => {
    assert.isFalse(Schema.is(BodyProfile)({ ...adult, weightKg: 2 }))
    assert.isFalse(Schema.is(BodyProfile)({ ...adult, heightCm: 40 }))
  })

  it.prop("gives a positive estimate for every adult profile it accepts", [BodyProfile], ([body]) => {
    const estimate = estimateEnergy(true, Option.some(body))
    return body.ageYears < 18
      ? estimate._tag === "NotEstimated"
      : estimate._tag === "Estimated" && estimate.restingKcal > 0 && estimate.dailyKcal > estimate.restingKcal
  })
})
