import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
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
    const estimate = estimateEnergy(Option.some(adult))
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      // 10 × 60 + 6.25 × 165 − 5 × 30 − 161
      assert.approximately(estimate.restingKcal, 1320.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1320.25 * 1.55, 1e-9)
    }
  })

  it("adds 5 instead of subtracting 161 for men", () => {
    const estimate = estimateEnergy(Option.some({ ...adult, sex: "male", activity: "sedentary" }))
    assert.strictEqual(estimate._tag, "Estimated")
    if (estimate._tag === "Estimated") {
      assert.approximately(estimate.restingKcal, 1486.25, 1e-9)
      assert.approximately(estimate.dailyKcal, 1486.25 * 1.2, 1e-9)
    }
  })

  it("gives no estimate to a Member who has not opted in or is under 18", () => {
    assert.deepStrictEqual(estimateEnergy(Option.none()), { _tag: "NotEstimated", reason: "notOptedIn" })
    assert.deepStrictEqual(estimateEnergy(Option.some({ ...adult, ageYears: 15 })), {
      _tag: "NotEstimated",
      reason: "underage"
    })
  })
})
