import {
  clipText,
  MealStateInput,
  PositiveQuantity,
  type Amount,
  type PantryAmount,
  type IsoDate,
  type MealSlot,
  type PantryItem,
  type PantryItemId,
  type SlotProgressWrite
} from "@refood/domain"
import { Option } from "effect"
import type { Week } from "../../../api/planApi.ts"
import { standingOf } from "../../plan/model/week.ts"

// Food made at home: which planned meals it is set aside for, and what using it in one writes.

/** One planned meal of a week that has a dish. */
export interface PlannedMeal {
  readonly weekStart: Week
  readonly slot: MealSlot
  readonly dish: string
}

/** The meals still to come that an item is set aside for. */
export const mealsFor = (itemId: PantryItemId, meals: readonly PlannedMeal[]): readonly PlannedMeal[] =>
  meals.filter(({ slot }) => !slot.eaten && slot.reserved.some((reserved) => reserved.pantryItemId === itemId))

/** The meals an item can still be planned into: from today on, and not eaten. */
export const openMeals = (meals: readonly PlannedMeal[], today: Date): readonly PlannedMeal[] =>
  meals.filter(({ slot, weekStart }) => !slot.eaten && standingOf(weekStart, slot.day, today) !== "past")

/** What is left of a measured item for one meal, once the other meals have theirs; none for a staple. */
export const freeFor = (
  item: PantryItem,
  meals: readonly PlannedMeal[],
  slot: MealSlot
): Option.Option<PantryAmount> => {
  if (item.stock._tag !== "Measured") return Option.none()
  const taken = mealsFor(item.id, meals)
    .filter((meal) => meal.slot.id !== slot.id)
    .flatMap((meal) => meal.slot.reserved)
    .filter((reserved) => reserved.pantryItemId === item.id)
    .reduce((sum, reserved) => sum + reserved.amount.quantity, 0)
  const left = item.stock.amount.quantity - taken
  return left > 0 ? Option.some({ ...item.stock.amount, quantity: PositiveQuantity.make(left) }) : Option.none()
}

export const isPast = (date: IsoDate, today: string): boolean => date < today

/** A reheating note is a short line, while how to use a food may be a paragraph. */
const noteLength = 200

/**
 * Sets an amount of an item aside for a meal, in place of what it had of that item. With
 * `reheatOnly` the meal becomes cooked, and how to use the food says how to reheat it.
 */
export const setAsideFor = (
  item: PantryItem,
  slot: MealSlot,
  amount: Amount,
  reheatOnly: boolean
): Omit<SlotProgressWrite, "version"> => {
  const reserved = [
    ...slot.reserved.filter((other) => other.pantryItemId !== item.id),
    { pantryItemId: item.id, amount }
  ]
  if (!reheatOnly) return { reserved }
  const note = Option.flatMap(item.homeMade, ({ howToUse }) => howToUse).pipe(
    Option.map((text) => clipText(text.trim(), noteLength, { measure: "utf16" }).trim()),
    Option.filter((text) => text !== "")
  )
  return { reserved, state: MealStateInput.cases.Cooked.make({ reheat: note }) }
}
