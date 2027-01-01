import { assert, describe, it } from "@effect/vitest"
import { FoodName, type SeenFood } from "@refood/domain"
import { Option } from "effect"
import { type PhotoTruth, scorePhoto } from "./support/photoEvaluation.ts"

const truth: PhotoTruth = {
  clear: [
    ["milk", "молок"],
    ["rice", "рис"]
  ],
  also: [["ice", "лід"]]
}

const seen = (name: string): SeenFood => ({
  name: FoodName.make(name),
  amount: Option.none(),
  place: "fridge",
  sure: true
})

describe("scoring a photo's proposal", () => {
  it("tells apart what was missed and what was made up", () => {
    const score = scorePhoto(
      truth,
      Option.some({ shows: "home", places: ["fridge"], foods: [seen("Свіже молоко"), seen("apple juice")] })
    )

    assert.deepStrictEqual(score.missed, ["rice"])
    assert.deepStrictEqual(
      score.invented.map(({ name }) => name),
      ["apple juice"]
    )
  })

  it("misses every clear food when nothing was proposed", () => {
    assert.deepStrictEqual(scorePhoto(truth, Option.none()), { proposed: [], missed: ["milk", "rice"], invented: [] })
  })
})
