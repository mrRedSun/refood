// What the Plan says about MealPreps in the week it shows. Pure.
import { addDays, type IsoDate, type MealPrepSummary, type WeekView } from "@refood/domain"
import { Option } from "effect"

export type WeekBand =
  | { readonly _tag: "Preps"; readonly preps: readonly [MealPrepSummary, ...MealPrepSummary[]] }
  /** Nothing is planned, and `meals` meals could be made ahead. */
  | { readonly _tag: "Offer"; readonly meals: number }
  | { readonly _tag: "Nothing" }

/** With fewer meals than this, cooking ahead saves nobody an evening. */
const worthIt = 3

export const weekBand = (
  { weekStart, slots }: Pick<WeekView, "weekStart" | "slots">,
  preps: readonly MealPrepSummary[],
  today: IsoDate
): WeekBand => {
  const ids = new Set(slots.map(({ slot }) => slot.id))
  const [first, ...rest] = preps
    .filter(
      ({ cookOn, slotIds }) =>
        (cookOn >= weekStart && cookOn <= addDays(weekStart, 6)) || slotIds.some((slotId) => ids.has(slotId))
    )
    .toSorted((a, b) => (a.cookOn < b.cookOn ? -1 : a.cookOn > b.cookOn ? 1 : 0))
  if (first !== undefined) return { _tag: "Preps", preps: [first, ...rest] }
  const meals = slots.filter(
    ({ slot }) =>
      slot.state._tag === "Uncooked" && Option.isSome(slot.recipeId) && addDays(weekStart, slot.day) >= today
  ).length
  return meals >= worthIt ? { _tag: "Offer", meals } : { _tag: "Nothing" }
}

/** How far a MealPrep is. */
export type Standing =
  | { readonly _tag: "Planned" }
  | { readonly _tag: "Underway"; readonly step: number }
  /** Everything is cooked, and the food is not put away yet. */
  | { readonly _tag: "Cooked" }
  | { readonly _tag: "Ended"; readonly left: readonly string[] }

export const standingOf = ({ archivedAt, dishes, steps, stepsDone }: MealPrepSummary): Standing => {
  if (Option.isSome(archivedAt)) {
    return { _tag: "Ended", left: dishes.filter(({ finished }) => !finished).map(({ name }) => name) }
  }
  if (stepsDone >= steps) return { _tag: "Cooked" }
  return stepsDone === 0 ? { _tag: "Planned" } : { _tag: "Underway", step: stepsDone + 1 }
}
