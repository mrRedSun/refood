import { RecipeId, ShoppingList, ShoppingListItemId, ToolCard } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { listLines, standingOf } from "../src/features/chat/cards/listLines.ts"
import { weekRows, weekTable } from "../src/features/chat/cards/weekCard.ts"
import { ids } from "./fixtures.ts"
import { planIds } from "./planFixtures.ts"

const dish = { recipeId: RecipeId.make(planIds.recipe), title: "Borshch" }

describe("the week a card carries", () => {
  const slot = (day: number, meal: string, recipe: unknown) => ({ day, meal, servings: 2, recipe })
  const card = Schema.decodeUnknownSync(ToolCard.cases.WeeklyPlan)({
    _tag: "WeeklyPlan",
    weekStart: "2027-01-04",
    slots: [slot(2, "dinner", dish), slot(2, "dinner", dish), slot(0, "breakfast", dish), slot(1, "lunch", null)]
  })

  it("has a row for each meal with a dish, in the order of a day, and seven days", () => {
    const table = weekTable(card.slots)
    expect(table.meals).toEqual(["breakfast", "dinner"])
    expect(table.days).toHaveLength(7)
    expect(table.days.map((places) => places.map((place) => place.dishes.length))).toEqual([
      [1, 0],
      [0, 0],
      [0, 2],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ])
    expect(table.dishes).toBe(3)
  })

  it("has no rows when nothing is planned", () => {
    expect(weekTable([]).meals).toEqual([])
  })
})

describe("the lines of a list card", () => {
  const item = (id: string, checked: boolean) => ({ id, name: id, amount: null, checked, source: "plan" })
  const other = "0b2d4f6a-8c0e-4a2b-9d4f-6a8c0e2a4b6d"
  const card = Schema.decodeUnknownSync(ToolCard.cases.ShoppingList)({
    _tag: "ShoppingList",
    listId: planIds.list,
    items: [item(planIds.milk, false), item(other, false)]
  })
  const list = Schema.decodeUnknownSync(ShoppingList)({
    id: planIds.list,
    householdId: ids.household,
    weeklyPlanId: planIds.plan,
    version: 2,
    items: [item(planIds.milk, true)]
  })
  const current = standingOf(card.listId, { _tag: "Ready", value: Option.some(list) })

  it("take the ticks of the list as it is now, and mark a line that left it", () => {
    expect(listLines(card, current, new Map()).map(({ checked, state }) => [checked, state])).toEqual([
      [true, "ticking"],
      [false, "removed"]
    ])
  })

  it("show a tick still on its way", () => {
    const pending = new Map([[ShoppingListItemId.make(planIds.milk), false]])
    expect(listLines(card, current, pending)[0]?.checked).toBe(false)
  })

  it("keep what the card carried while the list is not read, or once another replaced it", () => {
    const none = standingOf(card.listId, { _tag: "Ready", value: Option.none() })
    expect(none._tag).toBe("Replaced")
    for (const standing of [none, standingOf(card.listId, { _tag: "Loading" })]) {
      expect(listLines(card, standing, new Map()).map((line) => line.state)).toEqual(["waiting", "waiting"])
    }
  })
})

describe("the week where its days are stacked", () => {
  const dish = { meal: "dinner", dishes: [{ recipeId: RecipeId.make(crypto.randomUUID()), title: "Borshch" }] } as const
  const none = { meal: "dinner", dishes: [] } as const
  const week = (...planned: readonly number[]) =>
    [0, 1, 2, 3, 4, 5, 6].map((day) => [planned.includes(day) ? dish : none])
  const shown = (planned: readonly number[], today: Option.Option<number>) =>
    weekRows(week(...planned), today).map((row) =>
      row._tag === "Day" ? String(row.day) : `${String(row.from)}-${String(row.to)}`
    )

  it("folds two or more empty days in a row, and keeps a single one", () => {
    expect(shown([5], Option.none())).toEqual(["0-4", "5", "6"])
    expect(shown([1, 4], Option.none())).toEqual(["0", "1", "2-3", "4", "5-6"])
  })

  it("never folds today", () => {
    expect(shown([5], Option.some(2))).toEqual(["0-1", "2", "3-4", "5", "6"])
  })
})
