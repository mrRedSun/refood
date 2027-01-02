import { Schema } from "effect"
import { IsoDate } from "./Dates.ts"
import { MealPrepId, MealPrepRevisionId, MealSlotId } from "./Ids.ts"
import { MealPrep, PrepPlace } from "./MealPrep.ts"
import {
  cookingDay,
  FoodStorage,
  LeftOutReason,
  nextPrepStep,
  prepStorage,
  PrepTimeline,
  prepTimeline
} from "./MealPrepCooking.ts"
import { PlanChange, planChanges, PlannedMeal, type PlannedMeals } from "./MealPrepPlan.ts"
import { Meal } from "./Records.ts"
import { AggregateVersion } from "./Version.ts"

// A MealPrep as the app and the chef read it: what was written, and all that follows from it, from
// the plan as it is now and from the day.

export const MealPrepView = Schema.Struct({
  mealPrep: MealPrep,
  /** The covered meals as they are planned now. One that is no longer planned is left out. */
  meals: Schema.Array(PlannedMeal),
  timeline: PrepTimeline,
  /** Where each food goes and until when it keeps, cooked on its real day or the one that is likely now. */
  storage: Schema.Array(FoodStorage),
  planChanges: Schema.Array(PlanChange),
  /** The first step that is not done yet; none when all are. */
  nextStep: Schema.OptionFromNullOr(Schema.Int)
})
export type MealPrepView = typeof MealPrepView.Type

export const viewMealPrep = (mealPrep: MealPrep, meals: PlannedMeals, today: IsoDate): MealPrepView => ({
  mealPrep,
  meals: [...meals.values()].toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
  timeline: prepTimeline(mealPrep.content),
  storage: prepStorage(mealPrep, meals, cookingDay(mealPrep, today)),
  planChanges: planChanges(mealPrep, meals),
  nextStep: nextPrepStep(mealPrep)
})

/** One MealPrep in a list. */
export const MealPrepSummary = Schema.Struct({
  id: MealPrepId,
  cookOn: IsoDate,
  title: Schema.String,
  dishes: Schema.Array(Schema.Struct({ name: Schema.String, finished: Schema.Boolean })),
  /** The meals it was written for. */
  slotIds: Schema.Array(MealSlotId),
  /** The same meals with their day and time of day, as they were when it was written. */
  meals: Schema.Array(Schema.Struct({ slotId: MealSlotId, date: IsoDate, meal: Meal })),
  handsOnMinutes: Schema.Finite,
  totalMinutes: Schema.Finite,
  steps: Schema.Int,
  stepsDone: Schema.Int,
  /** The plan differs from what it was written for. */
  planChanged: Schema.Boolean,
  archivedAt: MealPrep.fields.archivedAt,
  version: AggregateVersion
})
export type MealPrepSummary = typeof MealPrepSummary.Type

export const summarizeMealPrep = (mealPrep: MealPrep, meals: PlannedMeals): MealPrepSummary => {
  const { handsOnMinutes, totalMinutes } = prepTimeline(mealPrep.content)
  return {
    id: mealPrep.id,
    cookOn: mealPrep.cookOn,
    title: mealPrep.content.title,
    dishes: mealPrep.content.dishes.map(({ name }, dish) => ({
      name,
      finished: mealPrep.finished.some((entry) => entry.dish === dish)
    })),
    slotIds: mealPrep.covers.map(({ slotId }) => slotId),
    meals: mealPrep.covers.map(({ slotId, date, meal }) => ({ slotId, date, meal })),
    handsOnMinutes,
    totalMinutes,
    steps: mealPrep.content.steps.length,
    stepsDone: mealPrep.progress.done.length,
    planChanged: planChanges(mealPrep, meals).length > 0,
    archivedAt: mealPrep.archivedAt,
    version: mealPrep.version
  }
}

/** Dishes that were cooked. */
export const FinishDishes = Schema.Struct({
  /** The revision the cook sees, since dishes are named by position in it. */
  revisionId: MealPrepRevisionId,
  /** Today when left out. */
  cookedOn: Schema.optionalKey(IsoDate),
  /** `places` are where foods were put, by position; the others go where they keep long enough. */
  dishes: Schema.Array(
    Schema.Struct({
      dish: Schema.Int,
      places: Schema.optionalKey(
        Schema.Array(Schema.Struct({ food: Schema.Int, place: PrepPlace })).check(Schema.isMaxLength(8))
      )
    })
  ).check(Schema.isMaxLength(20)),
  /** Ends the MealPrep with what is finished, leaving the other dishes uncooked. */
  end: Schema.Boolean
})
export type FinishDishes = typeof FinishDishes.Type

/** A meal that did not get the food made for it, which is in the Pantry for any meal. */
export const LeftOutMeal = Schema.Struct({ dish: Schema.Int, slotId: MealSlotId, reason: LeftOutReason })
export type LeftOutMeal = typeof LeftOutMeal.Type
