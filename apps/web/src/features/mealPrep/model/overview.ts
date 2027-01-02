// A MealPrep at a glance: what is made for which day, and how the time is spent. Pure.
import type { IsoDate, Meal, MealPrepView, PantryAmount, PrepPlace } from "@refood/domain"
import { mealsOfDish } from "@refood/domain"
import { Option } from "effect"
import type { Standing } from "./weekBand.ts"

export interface DishMeal {
  readonly date: IsoDate
  readonly meal: Meal
  /** Some of its food waits in the freezer. */
  readonly frozen: boolean
}

export interface DishRow {
  readonly dish: number
  readonly name: string
  readonly foods: readonly { readonly name: string; readonly amount: PantryAmount; readonly place: PrepPlace }[]
  readonly differs: Option.Option<string>
  /** In the order they are eaten. */
  readonly meals: readonly DishMeal[]
  /** Some is made for no planned meal. */
  readonly extra: boolean
  readonly finished: boolean
}

export const dishRows = ({ mealPrep, meals, storage }: MealPrepView): readonly DishRow[] =>
  mealPrep.content.dishes.map((dish, at) => {
    const stored = storage.filter((entry) => entry.dish === at)
    const frozenFor = new Set(
      stored
        .filter(({ place }) => place === "freezer")
        .flatMap(({ food }) => dish.foods[food]?.meals.map(({ slotId }) => slotId) ?? [])
    )
    const own = new Set(mealsOfDish(dish))
    return {
      dish: at,
      name: dish.name,
      foods: stored.flatMap(({ amount, food, place }) => {
        const name = dish.foods[food]?.name
        return name === undefined ? [] : [{ name, amount, place }]
      }),
      differs: Option.fromUndefinedOr(dish.differs),
      meals: meals
        .filter(({ slotId }) => own.has(slotId))
        .map(({ date, meal, slotId }) => ({ date, meal, frozen: frozenFor.has(slotId) })),
      extra: dish.foods.some((food) => food.extra !== undefined),
      finished: mealPrep.finished.some((entry) => entry.dish === at)
    }
  })

/** More days than this do not stand side by side. */
const mostColumns = 7

/** The days the food is eaten on, when they are few enough to be columns. */
export const mealDays = (rows: readonly DishRow[]): Option.Option<readonly IsoDate[]> => {
  const days = [...new Set(rows.flatMap(({ meals }) => meals.map(({ date }) => date)))].toSorted()
  return days.length === 0 || days.length > mostColumns ? Option.none() : Option.some(days)
}

/** A stretch of the whole time, both as shares of it from 0 to 1. */
export interface Stretch {
  readonly from: number
  readonly length: number
}

export interface Rhythm {
  /** When the cook is busy: a stretch a step, and putting the food away at the end. */
  readonly hands: readonly Stretch[]
  readonly storing: Stretch
  /** What cooks by itself meanwhile. */
  readonly runs: readonly (Stretch & { readonly name: string })[]
  /** The minutes written under the line, with where they stand. */
  readonly marks: readonly { readonly minutes: number; readonly at: number }[]
}

export const rhythm = ({ mealPrep: { content }, timeline }: MealPrepView): Rhythm => {
  const total = Math.max(1, timeline.totalMinutes)
  const stretch = (from: number, to: number): Stretch => ({ from: from / total, length: (to - from) / total })
  const every = [15, 30, 60, 120, 240].find((minutes) => total / minutes <= 5) ?? 480
  return {
    hands: timeline.steps.map(({ ends, starts }) => stretch(starts, ends)),
    storing: stretch(total - content.storingMinutes, total),
    runs: timeline.steps.flatMap(({ ends, timerEnds }, index) => {
      const name = content.steps[index]?.timer?.name
      return name === undefined || Option.isNone(timerEnds) ? [] : [{ name, ...stretch(ends, timerEnds.value) }]
    }),
    // One at the very end would run out of the line.
    marks: Array.from({ length: Math.floor(total / every) }, (_, index) => (index + 1) * every)
      .filter((minutes) => minutes <= total * 0.95)
      .map((minutes) => ({ minutes, at: minutes / total }))
  }
}

/** How far a MealPrep is, from all that is known of it. */
export const standingOfView = ({
  mealPrep: { archivedAt, content, finished, progress },
  nextStep
}: MealPrepView): Standing => {
  if (Option.isSome(archivedAt)) {
    const left = content.dishes.filter((_, dish) => !finished.some((entry) => entry.dish === dish))
    return { _tag: "Ended", left: left.map(({ name }) => name) }
  }
  if (Option.isNone(nextStep)) return { _tag: "Cooked" }
  return progress.done.length === 0 && progress.timers.length === 0
    ? { _tag: "Planned" }
    : { _tag: "Underway", step: nextStep.value + 1 }
}
