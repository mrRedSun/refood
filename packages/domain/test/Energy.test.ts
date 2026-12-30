import { assert, describe, it } from "@effect/vitest"
import { BodyProfile, estimateEnergy } from "../src/index.ts"

const adult: BodyProfile = {
  sex: "female",
  ageYears: 30,
  weightKg: 60,
  heightCm: 165,
  activity: "moderate",
  pregnant: false
}

describe("estimateEnergy", () => {
  it("applies Mifflin-St Jeor and the activity factor", () => {
    const estimate = estimateEnergy(adult)
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      // 10 × 60 + 6.25 × 165 − 5 × 30 − 161
      assert.approximately(estimate.restingKcal, 1320.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1320.25 * 1.55, 1e-9)
    }
  })

  it("adds 5 instead of subtracting 161 for men", () => {
    const estimate = estimateEnergy({ ...adult, sex: "male", activity: "sedentary" })
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      assert.approximately(estimate.restingKcal, 1486.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1486.25 * 1.2, 1e-9)
    }
  })

  it("gives no estimate for children or pregnant Members", () => {
    assert.deepStrictEqual(estimateEnergy({ ...adult, ageYears: 15 }), { _tag: "NotEstimated", reason: "underage" })
    assert.deepStrictEqual(estimateEnergy({ ...adult, pregnant: true }), { _tag: "NotEstimated", reason: "pregnant" })
  })
})
