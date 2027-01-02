import { Schema } from "effect"
import { MondayDate } from "./Dates.ts"
import { AgentCheckpointId, ChatCardId, RecipeId } from "./Ids.ts"
import { eaterCount } from "./Planning.ts"
import { Eaters, Meal, type MealSlot, sameEaters } from "./Records.ts"

// A week the chef put together, before anything of it is saved: each dish a saved Recipe, a
// suggestion of the same chat by its card, or a short text such as "leftovers of Monday's pasta".
// One tap saves the suggestions and fills the week (docs/ARCHITECTURE.md, "A week from the chef").

/** The most dishes one draft holds: four meals a day, a few dishes each. */
export const maxDraftDishes = 60

/** What a dish of the draft is. */
export const DraftDish = Schema.TaggedUnion({
  /** A Recipe the Household has, under the title it had when the chef put it in. */
  Saved: { recipeId: RecipeId, title: Schema.NonEmptyString },
  /** A suggestion of the same chat, saved as a Recipe when the week is taken over. */
  Suggested: { cardId: ChatCardId, title: Schema.NonEmptyString },
  /** Something that needs no Recipe. It is shown, and no slot is filled for it. */
  Note: { text: Schema.NonEmptyString.check(Schema.isMaxLength(120)) }
})
export type DraftDish = typeof DraftDish.Type

/** One dish of one meal of the draft, for everyone or for some Members. */
export const DraftEntry = Schema.Struct({
  day: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
  meal: Meal,
  dish: DraftDish,
  eatenBy: Eaters
})
export type DraftEntry = typeof DraftEntry.Type

export const WeekDraft = Schema.Struct({
  weekStart: MondayDate,
  entries: Schema.Array(DraftEntry).check(Schema.isMinLength(1), Schema.isMaxLength(maxDraftDishes))
})
export type WeekDraft = typeof WeekDraft.Type

/** What a tap wrote: the Recipes saved and the dishes planned, undone together. */
export const WeekDraftApplied = Schema.Struct({
  at: Schema.DateTimeUtcFromString,
  checkpointId: AgentCheckpointId,
  saved: Schema.Int,
  planned: Schema.Int
})
export type WeekDraftApplied = typeof WeekDraftApplied.Type

/** What the Member chose for meals of the plan that hold a dish already. */
export const TakenMeals = Schema.Literals(["keep", "replace"])
export type TakenMeals = typeof TakenMeals.Type

/** A draft as the Member taps it: the dishes they left out, by position, and the taken meals. */
export const WeekDraftApplyRequest = Schema.Struct({
  leftOut: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxDraftDishes - 1 }))).check(
    Schema.isUnique()
  ),
  taken: TakenMeals
})
export type WeekDraftApplyRequest = typeof WeekDraftApplyRequest.Type

export class WeekDraftNotFound extends Schema.TaggedError<WeekDraftNotFound>()(
  "WeekDraftNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** A later draft of the chat stands in front of this one. */
export class WeekDraftSuperseded extends Schema.TaggedError<WeekDraftSuperseded>()(
  "WeekDraftSuperseded",
  {},
  { httpApiStatus: 409 }
) {}

/** A Recipe, suggestion or Member the draft names is gone, so nothing was written. */
export class WeekDraftStale extends Schema.TaggedError<WeekDraftStale>()(
  "WeekDraftStale",
  {},
  { httpApiStatus: 409 }
) {}

/** A day and a meal, as a key. */
const mealKey = (day: number, meal: Meal): string => `${String(day)} ${meal}`

/** The dishes a tap would plan: those not left out and not a short text. */
export const plannedEntries = (draft: WeekDraft, leftOut: Iterable<number>): readonly DraftEntry[] => {
  const out = new Set(leftOut)
  return draft.entries.filter((entry, index) => !out.has(index) && entry.dish._tag !== "Note")
}

/**
 * The meals of the draft that hold a dish in the plan already, in the order of the week. An empty
 * slot holds nothing.
 */
export const takenMeals = (
  draft: WeekDraft,
  slots: readonly MealSlot[],
  leftOut: Iterable<number> = []
): readonly { readonly day: number; readonly meal: Meal }[] => {
  const wanted = new Set(plannedEntries(draft, leftOut).map((entry) => mealKey(entry.day, entry.meal)))
  const taken = new Map<string, { readonly day: number; readonly meal: Meal }>()
  for (const slot of slots) {
    const key = mealKey(slot.day, slot.meal)
    if (slot.recipeId._tag === "Some" && wanted.has(key)) taken.set(key, { day: slot.day, meal: slot.meal })
  }
  return [...taken.values()].sort(
    (left, right) => left.day - right.day || Meal.literals.indexOf(left.meal) - Meal.literals.indexOf(right.meal)
  )
}

/** What a tap does to a week's slots. */
export interface DraftPlan {
  /** The slots to remove first: those of replaced meals, and empty ones where a dish goes. */
  readonly remove: readonly MealSlot[]
  /** The dishes to plan, each with its servings. */
  readonly add: readonly (DraftEntry & { readonly servings: number })[]
}

/**
 * Decides what a tap writes on the week as it is. A meal that holds a dish keeps it, and gets none
 * of the draft's, unless the Member chose to replace it. A dish the draft names twice for the same
 * meal and people is planned once. Servings are the number of people a dish is for.
 */
export const draftPlan = (
  draft: WeekDraft,
  slots: readonly MealSlot[],
  request: WeekDraftApplyRequest,
  householdSize: number
): DraftPlan => {
  const planned = plannedEntries(draft, request.leftOut)
  const taken = new Set(takenMeals(draft, slots, request.leftOut).map(({ day, meal }) => mealKey(day, meal)))
  const wanted = new Set(planned.map((entry) => mealKey(entry.day, entry.meal)))
  const replacing = (key: string) => taken.has(key) && request.taken === "replace"
  const remove = slots.filter((slot) => {
    const key = mealKey(slot.day, slot.meal)
    return wanted.has(key) && (replacing(key) || (!taken.has(key) && slot.recipeId._tag === "None"))
  })
  const seen: DraftEntry[] = []
  const add = planned.flatMap((entry) => {
    const key = mealKey(entry.day, entry.meal)
    if (taken.has(key) && !replacing(key)) return []
    const twice = seen.some(
      (other) =>
        mealKey(other.day, other.meal) === key &&
        sameDish(other.dish, entry.dish) &&
        sameEaters(other.eatenBy, entry.eatenBy)
    )
    if (twice) return []
    seen.push(entry)
    return [{ ...entry, servings: Math.max(1, eaterCount(entry.eatenBy, householdSize)) }]
  })
  return { remove, add }
}

const sameDish = (left: DraftDish, right: DraftDish): boolean =>
  left._tag === "Saved" && right._tag === "Saved"
    ? left.recipeId === right.recipeId
    : left._tag === "Suggested" && right._tag === "Suggested"
      ? left.cardId === right.cardId
      : false

/** The suggestions a tap saves, each once, in the order of the week. */
export const suggestedCards = (entries: readonly DraftEntry[]): readonly ChatCardId[] => [
  ...new Set(entries.flatMap((entry) => (entry.dish._tag === "Suggested" ? [entry.dish.cardId] : [])))
]
