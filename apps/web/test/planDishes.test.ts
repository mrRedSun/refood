import { MondayDate, RecipeId } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { dayAt, nextDish } from "../src/features/plan/model/dishes.ts"
import { planIds, weekView } from "./planFixtures.ts"

const monday = weekView(MondayDate.make("2027-01-04"), { planned: true }).slots

describe("the next dish of today", () => {
  it("is dinner until midnight, and passes over a dish without a Recipe", () => {
    expect(nextDish(monday, 9)?.slot.meal).toBe("dinner")
    expect(nextDish(monday, 23)?.slot.meal).toBe("dinner")
    const bare = monday.map((dish) => ({ ...dish, slot: { ...dish.slot, recipeId: Option.none<RecipeId>() } }))
    expect(nextDish(bare, 9)).toBeUndefined()
    expect(nextDish(monday, 9)?.slot.recipeId).toEqual(Option.some(RecipeId.make(planIds.recipe)))
  })

  it("leaves breakfast behind at 11 and lunch at 16", () => {
    const day = (["breakfast", "lunch", "dinner"] as const).flatMap((meal) =>
      monday.map((dish) => ({ ...dish, slot: { ...dish.slot, meal } }))
    )
    expect([10, 11, 15, 16].map((hour) => nextDish(day, hour)?.slot.meal)).toEqual([
      "breakfast",
      "lunch",
      "lunch",
      "dinner"
    ])
  })
})

describe("the day being read", () => {
  it("is the last whose top has passed the bar, and the first before any has", () => {
    expect(dayAt([300, 500, 700], 200)).toBe(0)
    expect(dayAt([-400, 90, 700], 200)).toBe(1)
    expect(dayAt([-900, -700, -100], 200)).toBe(2)
  })
})
