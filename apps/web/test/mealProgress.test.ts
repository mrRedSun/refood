import { MealSlot, MealSlotId, PantryItemId, PositiveQuantity, type PantryItem } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { changeFrom, draftOf, rebaseDraft } from "../src/features/pantry/model/form.ts"
import { freeFor, mealsFor, openMeals, setAsideFor, type PlannedMeal } from "../src/features/pantry/model/homeMade.ts"
import { saysStates, thawOf, todoOf } from "../src/features/plan/progress.ts"
import { weekOf } from "../src/features/plan/model/week.ts"
import { homeMadeItem } from "./pantryFixtures.ts"
import { mondaySlot } from "./planFixtures.ts"

const decodeSlot = Schema.decodeUnknownSync(MealSlot)
/** Wednesday of the week of Monday 2027-01-04. */
const wednesday = new Date(2027, 0, 6, 12)
const week = weekOf(wednesday)

const soup = homeMadeItem(1, "Borshch", "freezer", 900)

const holding = (quantity: number, item: PantryItem = soup) => ({
  pantryItemId: item.id,
  amount: { quantity, unit: "g" }
})

const slot = (overrides: Readonly<Record<string, unknown>> = {}): MealSlot =>
  decodeSlot({ ...mondaySlot, ...overrides })

const meal = (overrides: Readonly<Record<string, unknown>> = {}): PlannedMeal => ({
  weekStart: week,
  slot: slot(overrides),
  dish: "Borshch"
})

const other = MealSlotId.make("4d6f8b0c-2e3a-4c7d-9e1f-000000000002")
const steps = [{ text: "Bake it.", timerSeconds: 1500 }]
const prepped = { _tag: "Prepped", steps, revisionId: "9c1e3a5b-7d9f-4b2c-8e4a-6f8b0d2e4a6c", origin: "chef" }
const cooked = (reheat: string | null) => ({ _tag: "Cooked", reheat, origin: "chef" })

describe("what is left to do for a meal", () => {
  it("cooks an uncooked one, finishes a prepped one and only reheats a cooked one", () => {
    expect(todoOf(slot(), Option.none())).toEqual({ _tag: "Cook", minutes: Option.none() })
    expect(todoOf(slot({ state: prepped }), Option.none())).toEqual({ _tag: "Finish", minutes: Option.some(25) })
    expect(todoOf(slot({ state: cooked("Warm in a pan.") }), Option.none())).toEqual({
      _tag: "Reheat",
      note: Option.some("Warm in a pan.")
    })
  })

  it("says nothing of states in a week with nothing made ahead", () => {
    expect(saysStates([slot(), slot({ id: other, eaten: true })])).toBe(false)
    expect(saysStates([slot(), slot({ id: other, state: cooked(null) })])).toBe(true)
  })

  it.each([
    [1, Option.none()],
    [2, Option.some({ _tag: "Now" })],
    [3, Option.some({ _tag: "Today" })],
    [5, Option.some({ _tag: "On", day: 4 })]
  ])("says when frozen food for day %i moves to the fridge", (day, expected) => {
    const planned = slot({ day, reserved: [holding(300)] })
    expect(thawOf(planned, new Set([soup.id]), week, wednesday)).toEqual(expected)
  })

  it("asks nothing of food that is not frozen, or of a meal already eaten", () => {
    const planned = { day: 3, reserved: [holding(300)] }
    expect(thawOf(slot(planned), new Set<PantryItemId>(), week, wednesday)).toEqual(Option.none())
    expect(thawOf(slot({ ...planned, eaten: true }), new Set([soup.id]), week, wednesday)).toEqual(Option.none())
  })
})

describe("food made at home in a meal", () => {
  it("is planned for the uneaten meals that hold it, and can go into those still to come", () => {
    const held = meal({ day: 3, reserved: [holding(300)] })
    const eaten = meal({ id: other, day: 4, eaten: true, reserved: [holding(300)] })
    const past = meal({ id: other, day: 0 })
    expect(mealsFor(soup.id, [held, eaten, past])).toEqual([held])
    expect(openMeals([held, eaten, past], wednesday)).toEqual([held])
  })

  it("leaves free what other meals do not hold", () => {
    const mine = meal({ day: 3, reserved: [holding(300)] })
    const theirs = meal({ id: other, day: 4, reserved: [holding(200)] })
    const free = freeFor(soup, [mine, theirs], mine.slot)
    expect(free).toEqual(Option.some({ quantity: PositiveQuantity.make(700), unit: "g" }))
    const all = meal({ id: other, day: 4, reserved: [holding(900)] })
    expect(freeFor(soup, [mine, all], mine.slot)).toEqual(Option.none())
  })

  it("keeps the other food of the meal and replaces what it had of this one", () => {
    const bread = homeMadeItem(2, "Dough", "fridge", 500)
    const planned = slot({ reserved: [holding(100, bread), holding(100)] })
    const amount = { quantity: PositiveQuantity.make(300), unit: "g" as const }
    expect(setAsideFor(soup, planned, amount, false)).toEqual({
      reserved: [
        { pantryItemId: bread.id, amount: { quantity: 100, unit: "g" } },
        { pantryItemId: soup.id, amount }
      ]
    })
    expect(setAsideFor(soup, planned, amount, true)).toMatchObject({
      state: { _tag: "Cooked", reheat: Option.some("Warm in a pan.") }
    })
  })

  it("writes only the home-made parts that changed, and refuses an emptied one", () => {
    const draft = draftOf(soup, "en")
    const typed = (howToUse: string) => ({
      ...draft,
      home: Option.map(draft.home, (home) => ({ ...home, howToUse }))
    })
    expect(changeFrom(draft, soup, [])).toEqual({ _tag: "Unchanged" })
    expect(changeFrom(typed("Boil it."), soup, [])).toMatchObject({
      change: { _tag: "Set", homeMade: { howToUse: "Boil it." } }
    })
    expect(changeFrom(typed(" "), soup, [])).toEqual({ _tag: "Invalid", field: "home" })
  })

  it("keeps what was typed about a food when it changes elsewhere", () => {
    const draft = draftOf(soup, "en")
    const typed = { ...draft, home: Option.map(draft.home, (home) => ({ ...home, howToUse: "Boil it." })) }
    const rebased = rebaseDraft(typed, soup, homeMadeItem(1, "Borshch", "freezer", 600), "en")
    expect(rebased.quantity).toBe("600")
    expect(Option.map(rebased.home, (home) => home.howToUse)).toEqual(Option.some("Boil it."))
  })
})
