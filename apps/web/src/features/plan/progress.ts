// How far a planned meal has come, and what is still to be done for it. Pure.
import type { MealSlot, PantryItemId, RecipeContent } from "@refood/domain"
import { Option } from "effect"
import type { Week } from "../../api/planApi.ts"
import { stepDurations } from "../cooking/model/session.ts"
import { standingOf } from "./model/week.ts"

export type Standing = ReturnType<typeof standingOf>

/** What is left to do for a meal, by its state, with how long it takes where that is known. */
export type Todo =
  | { readonly _tag: "Cook"; readonly minutes: Option.Option<number> }
  | { readonly _tag: "Finish"; readonly minutes: Option.Option<number> }
  | { readonly _tag: "Reheat"; readonly note: Option.Option<string> }

const positive = (minutes: number): Option.Option<number> => (minutes > 0 ? Option.some(minutes) : Option.none())

/** The whole time a Recipe states: its total, else its work and its cooking. */
const cookingMinutes = ({ totalMinutes, prepMinutes, cookMinutes }: RecipeContent): Option.Option<number> =>
  positive(totalMinutes ?? (prepMinutes ?? 0) + (cookMinutes ?? 0))

/** The time the finishing steps name, rounded up to minutes. */
export const finishingMinutes = (steps: RecipeContent["steps"]): Option.Option<number> =>
  positive(Math.ceil(steps.flatMap(stepDurations).reduce((total, seconds) => total + seconds, 0) / 60))

export const todoOf = ({ state }: MealSlot, content: Option.Option<RecipeContent>): Todo => {
  switch (state._tag) {
    case "Uncooked":
      return { _tag: "Cook", minutes: Option.flatMap(content, cookingMinutes) }
    case "Prepped":
      return { _tag: "Finish", minutes: finishingMinutes(state.steps) }
    case "Cooked":
      return { _tag: "Reheat", note: state.reheat }
  }
}

/** A week with nothing made ahead says nothing about states: every dish would read the same. */
export const saysStates = (slots: readonly MealSlot[]): boolean => slots.some((slot) => slot.state._tag !== "Uncooked")

/** When food kept frozen for a meal moves to the fridge: the day before it. */
export type Thaw =
  | { readonly _tag: "Now" }
  | { readonly _tag: "Today" }
  /** On a day still to come, 0 for Monday. */
  | { readonly _tag: "On"; readonly day: number }

export const thawOf = (
  slot: MealSlot,
  frozen: ReadonlySet<PantryItemId>,
  week: Week,
  now: Date
): Option.Option<Thaw> => {
  if (slot.eaten || !slot.reserved.some(({ pantryItemId }) => frozen.has(pantryItemId))) return Option.none()
  const meal = standingOf(week, slot.day, now)
  if (meal === "past") return Option.none()
  if (meal === "today") return Option.some({ _tag: "Now" })
  return standingOf(week, slot.day - 1, now) === "today"
    ? Option.some({ _tag: "Today" })
    : // The day before a Monday is the Sunday.
      Option.some({ _tag: "On", day: (slot.day + 6) % 7 })
}
