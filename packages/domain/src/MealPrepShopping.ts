import { Option } from "effect"
import { mondayOf } from "./Calendar.ts"
import type { IsoDate } from "./Dates.ts"
import type { MealSlotId } from "./Ids.ts"
import type { MealPrep } from "./MealPrep.ts"
import { mealsOfDish, type PlannedMeals } from "./MealPrepPlan.ts"
import { MealState } from "./Meals.ts"
import type { Ingredient } from "./Recipe.ts"
import type { MealSlot } from "./Records.ts"

// The ShoppingList follows a MealPrep: for the dishes still to cook it buys what the steps use, in
// place of what the Recipes of their meals list, and on the day itself only what finishing takes.

/** What a MealPrep still needs bought, and how its meals stand once it is cooked. */
export interface PrepShopping {
  /** The Monday of the week whose ShoppingList buys it all. */
  readonly week: IsoDate
  readonly lines: readonly Ingredient[]
  readonly states: ReadonlyMap<MealSlotId, MealState>
}

/**
 * What an active MealPrep still needs. A dish counts while it makes extra or one of its meals waits
 * for it, and then whole, as the steps are written. It is bought for the week of the first meal that
 * waits. When none does, what is left stays with the week it was written for, or goes with the day it
 * is cooked when it was for no meal at all.
 */
export const prepShopping = (
  prep: Pick<MealPrep, "content" | "covers" | "finished" | "cookOn" | "origin">,
  meals: PlannedMeals
): PrepShopping => {
  const states = new Map<MealSlotId, MealState>()
  const dates: IsoDate[] = []
  const wanted = new Set<number>()
  prep.content.dishes.forEach((dish, index) => {
    if (prep.finished.some((entry) => entry.dish === index)) {
      return
    }
    if (dish.foods.some((food) => food.extra !== undefined)) {
      wanted.add(index)
    }
    for (const slotId of mealsOfDish(dish)) {
      const meal = meals.get(slotId)
      const covered = prep.covers.find((entry) => entry.slotId === slotId)
      if (
        meal === undefined ||
        covered === undefined ||
        meal.eaten ||
        meal.state !== "Uncooked" ||
        !Option.contains(meal.recipeId, covered.recipeId)
      ) {
        continue
      }
      wanted.add(index)
      dates.push(meal.date)
      states.set(
        slotId,
        dish.finishing === undefined
          ? MealState.cases.Cooked.make({ reheat: Option.none(), origin: prep.origin })
          : MealState.cases.Prepped.make({
              steps: dish.finishing,
              revisionId: covered.revisionId,
              origin: prep.origin
            })
      )
    }
  })
  const lines = prep.content.steps
    .flatMap((step) => step.uses ?? [])
    .filter((use) => use.fromStep === undefined)
    .flatMap((use) =>
      use.dishes
        .filter(({ dish }) => wanted.has(dish))
        .map(({ amount }): Ingredient => ({
          name: use.food,
          amount: Option.fromUndefinedOr(amount),
          confidence: Option.none(),
          grams: Option.none(),
          nutrition: Option.none()
        }))
    )
  const serving = dates.length > 0 ? dates : prep.covers.map(({ date }) => date)
  const first = serving.reduce((least, date) => (date < least ? date : least), serving[0] ?? prep.cookOn)
  return { week: mondayOf(first), lines, states }
}

/**
 * The MealPreps to buy for along with `slots`, meals of the weeks that start on `weeks`. One that
 * cooks for meals counts when one of them is among `slots`; one that only makes extra counts for
 * `extra`, since it belongs to no meal.
 */
export const boughtWith = (
  preps: readonly PrepShopping[],
  slots: readonly Pick<MealSlot, "id">[],
  weeks: readonly IsoDate[],
  extra: boolean
): readonly PrepShopping[] =>
  preps.filter(
    ({ states, week }) => weeks.includes(week) && (states.size === 0 ? extra : slots.some(({ id }) => states.has(id)))
  )

/** A week's meals as they stand once the MealPreps are cooked, for working out what else to buy. */
export const afterPreps = (slots: readonly MealSlot[], preps: readonly PrepShopping[]): readonly MealSlot[] =>
  slots.map((slot) => {
    const state = preps.flatMap(({ states }) => Option.toArray(Option.fromUndefinedOr(states.get(slot.id))))[0]
    return state === undefined ? slot : { ...slot, state }
  })
