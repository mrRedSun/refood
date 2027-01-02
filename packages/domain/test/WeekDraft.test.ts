import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import {
  ChatCardId,
  draftPlan,
  Eaters,
  everyone,
  IsoDate,
  MealSlot,
  MemberId,
  RecipeId,
  suggestedCards,
  takenMeals,
  type WeekDraft
} from "../src/index.ts"

const roman = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d8b01")
const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d8b02")
const borshch = RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d8a01")
const syrnyky = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d8c01")
const only = (...memberIds: readonly MemberId[]) => Eaters.cases.Members.make({ memberIds })

const draft: WeekDraft = {
  weekStart: IsoDate.make("2027-01-04"),
  entries: [
    { day: 0, meal: "dinner", eatenBy: everyone, dish: { _tag: "Suggested", cardId: syrnyky, title: "Сирники" } },
    { day: 1, meal: "breakfast", eatenBy: only(roman), dish: { _tag: "Saved", recipeId: borshch, title: "Борщ" } },
    { day: 1, meal: "breakfast", eatenBy: only(olena), dish: { _tag: "Suggested", cardId: syrnyky, title: "Сирники" } },
    { day: 2, meal: "lunch", eatenBy: everyone, dish: { _tag: "Note", text: "Leftovers" } },
    { day: 2, meal: "dinner", eatenBy: everyone, dish: { _tag: "Saved", recipeId: borshch, title: "Борщ" } },
    { day: 2, meal: "dinner", eatenBy: everyone, dish: { _tag: "Saved", recipeId: borshch, title: "Борщ" } }
  ]
}

let counter = 0
const slot = (day: number, meal: string, recipeId: RecipeId | null) => {
  counter += 1
  return Schema.decodeUnknownSync(MealSlot)({
    id: `0193f0a4-6c1e-7a3b-9f2d-${counter.toString().padStart(12, "0")}`,
    weeklyPlanId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d8d00",
    day,
    meal,
    recipeId,
    servings: 2,
    version: 0
  })
}

describe("a chef's week", () => {
  it("names the meals that already hold a dish, not those the Member left out or that are empty", () => {
    const monday = slot(0, "dinner", borshch)
    const empty = slot(1, "breakfast", null)
    const elsewhere = slot(5, "lunch", borshch)
    assert.deepStrictEqual(takenMeals(draft, [empty, elsewhere, monday]), [{ day: 0, meal: "dinner" }])
    assert.deepStrictEqual(takenMeals(draft, [monday], [0]), [])
  })

  it("keeps a taken meal, or replaces it, and plans each dish once for as many people as it is for", () => {
    const monday = slot(0, "dinner", borshch)
    const empty = slot(1, "breakfast", null)
    const keep = draftPlan(draft, [monday, empty], { leftOut: [], taken: "keep" }, 2)
    assert.deepStrictEqual(
      keep.remove.map((removed) => removed.id),
      [empty.id]
    )
    assert.deepStrictEqual(
      keep.add.map(({ day, meal, servings }) => `${String(day)} ${meal} x${String(servings)}`),
      ["1 breakfast x1", "1 breakfast x1", "2 dinner x2"]
    )
    const replace = draftPlan(draft, [monday, empty], { leftOut: [1], taken: "replace" }, 2)
    assert.deepStrictEqual(
      replace.remove.map((removed) => removed.id),
      [monday.id, empty.id]
    )
    assert.deepStrictEqual(
      replace.add.map(({ day, meal }) => `${String(day)} ${meal}`),
      ["0 dinner", "1 breakfast", "2 dinner"]
    )
  })

  it("saves each suggestion once, and plans nothing for a short text", () => {
    assert.deepStrictEqual(suggestedCards(draft.entries), [syrnyky])
    const plan = draftPlan(draft, [], { leftOut: [0, 1, 2, 4, 5], taken: "keep" }, 2)
    assert.deepStrictEqual(plan, { remove: [], add: [] })
  })
})
