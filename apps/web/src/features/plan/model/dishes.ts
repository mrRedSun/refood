import { Meal, type WeekView } from "@refood/domain"
import { Option } from "effect"

/** A planned dish with what one serving of it holds. */
export type PlannedDish = WeekView["slots"][number]

/** A day's dishes, breakfast first. A meal may hold several. */
export const dishesOn = (slots: readonly PlannedDish[], day: number): readonly PlannedDish[] =>
  Meal.literals.flatMap((meal) => slots.filter(({ slot }) => slot.day === day && slot.meal === meal))

/** The meals of a day that hold nothing. */
export const openMeals = (slots: readonly PlannedDish[], day: number): readonly Meal[] =>
  Meal.literals.filter((meal) => !slots.some(({ slot }) => slot.day === day && slot.meal === meal))

const mealsAhead = (hour: number): readonly Meal[] =>
  hour < 11 ? Meal.literals : hour < 16 ? ["lunch", "dinner", "snack"] : ["dinner", "snack"]

/**
 * Today's dish to cook next: the first with a Recipe whose meal is not over. Breakfast is over at
 * 11:00 and lunch at 16:00; dinner and a snack last the day.
 */
export const nextDish = (today: readonly PlannedDish[], hour: number): PlannedDish | undefined => {
  const ahead = mealsAhead(hour)
  return today.find(({ slot }) => ahead.includes(slot.meal) && Option.isSome(slot.recipeId))
}

/** The day being read: the last whose top is above `line`, and the first before any is. */
export const dayAt = (tops: readonly number[], line: number): number =>
  Math.max(
    0,
    tops.findLastIndex((top) => top <= line)
  )
