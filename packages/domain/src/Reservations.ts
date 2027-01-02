import { Option, Result, Schema } from "effect"
import type { IsoDate } from "./Dates.ts"
import { MealSlotId, PantryItemId } from "./Ids.ts"
import { Reservation, type ReservationInput } from "./Meals.ts"
import {
  inPantryUnits,
  matchNeed,
  PantryAmount,
  PantryChange,
  PantryItemNotFound,
  PantryStock,
  PantryUnitMismatch,
  PantryUsed,
  type PantryItem,
  type PantryUnitNotConvertible,
  type PantryAmountTooLarge
} from "./Pantry.ts"
import type { PrepShopping } from "./MealPrepShopping.ts"
import { PositiveQuantity } from "./Quantity.ts"
import { mealLines, planShopping, type RecipeLookup, type RevisionLookup } from "./Planning.ts"
import type { Ingredient } from "./Recipe.ts"
import type { MealSlot } from "./Records.ts"
import { aggregateShoppingList, inThousandths } from "./Shopping.ts"

// What meals hold of the Pantry. Food held for a meal is not offered to another one, and eating the
// meal takes it away. Nothing here rewrites a reservation when the Pantry changes under it: what is
// held is then simply more than what is there, until somebody corrects one of them.

/** A reservation of a meal that has not been eaten. */
export interface Hold extends Reservation {
  readonly slotId: MealSlotId
  /** The day the meal is planned for. */
  readonly date: IsoDate
}

/** A meal whose day has passed and that nobody marked as eaten, with the food it still holds. */
export interface UnmarkedMeal {
  readonly slotId: MealSlotId
  readonly date: IsoDate
  readonly reserved: readonly Reservation[]
}

/** The meals before `today` that still hold food, in the order of `holds`. */
export const unmarkedMeals = (holds: readonly Hold[], today: IsoDate): readonly UnmarkedMeal[] =>
  [
    ...Map.groupBy(
      holds.filter(({ date }) => date < today),
      ({ slotId }) => slotId
    ).values()
  ].flatMap((reserved) => reserved.slice(0, 1).map(({ date, slotId }) => ({ slotId, date, reserved })))

/** More was reserved of an item than no other meal holds. `free` is none when nothing is. */
export class PantryAmountNotFree extends Schema.TaggedError<PantryAmountNotFree>()(
  "PantryAmountNotFree",
  { itemId: PantryItemId, itemName: Schema.String, free: Schema.OptionFromNullOr(PantryAmount) },
  { httpApiStatus: 409 }
) {}

export type ReservationRefusal =
  PantryItemNotFound | PantryUnitMismatch | PantryUnitNotConvertible | PantryAmountTooLarge | PantryAmountNotFree

const stockOf = (item: PantryItem): number =>
  item.stock._tag === "Measured" ? inThousandths(item.stock.amount.quantity) : 0

const heldOf = (holds: readonly Reservation[], itemId: PantryItemId): number =>
  holds
    .filter((hold) => hold.pantryItemId === itemId)
    .reduce((sum, hold) => sum + inThousandths(hold.amount.quantity), 0)

const amount = (thousandths: number, unit: PantryAmount["unit"]): PantryAmount => ({
  quantity: PositiveQuantity.make(thousandths / 1000),
  unit
})

const withStock = (item: PantryItem, thousandths: number): readonly PantryItem[] => {
  if (item.stock._tag === "Staple") {
    return [item]
  }
  const left = Math.min(thousandths, stockOf(item))
  return left <= 0
    ? []
    : [{ ...item, stock: PantryStock.cases.Measured.make({ amount: amount(left, item.stock.amount.unit) }) }]
}

const free = (item: PantryItem, holds: readonly Reservation[]): number =>
  Math.max(0, stockOf(item) - heldOf(holds, item.id))

/** The Pantry as it can be offered: each item less what is held of it, without one held whole. */
export const freePantry = (pantry: readonly PantryItem[], holds: readonly Reservation[]): readonly PantryItem[] =>
  pantry.flatMap((item) => withStock(item, free(item, holds)))

/** A meal being shopped for, or the meals one MealPrep cooks, with the ingredient lines still needed. */
export interface ShoppedMeal {
  readonly slotIds: readonly MealSlotId[]
  readonly lines: readonly Ingredient[]
}

/** How much of what a meal holds of an item is food the meal itself still needs. */
const ownUse = (item: PantryItem, held: number, meal: ShoppedMeal): number => {
  const needed = aggregateShoppingList(meal.lines).filter((need) => matchNeed(need, item) === "clear")
  const wanted = needed.reduce(
    // A need without an amount is answered by any amount of the food.
    (sum, need) =>
      sum + Option.match(need.amount, { onNone: () => held, onSome: ({ quantity }) => inThousandths(quantity) }),
    0
  )
  return Math.min(held, wanted)
}

/**
 * How much of what `meals` hold of an item they use themselves. A meal a MealPrep cooks is shopped
 * for twice, with it and on its own day, but holds its food once, so each takes from what is left.
 * Single meals go first, since a MealPrep can also take from its other meals.
 */
const ownUses = (item: PantryItem, holds: readonly Hold[], meals: readonly ShoppedMeal[]): number => {
  const left = new Map<MealSlotId, number>()
  for (const { amount: reserved, pantryItemId, slotId } of holds) {
    if (pantryItemId === item.id) {
      left.set(slotId, (left.get(slotId) ?? 0) + inThousandths(reserved.quantity))
    }
  }
  let uses = 0
  for (const meal of meals.toSorted((a, b) => a.slotIds.length - b.slotIds.length)) {
    const held = meal.slotIds.reduce((sum, slotId) => sum + (left.get(slotId) ?? 0), 0)
    if (held === 0) {
      continue
    }
    let taking = ownUse(item, held, meal)
    uses += taking
    for (const slotId of meal.slotIds) {
      const there = left.get(slotId) ?? 0
      const taken = Math.min(there, taking)
      left.set(slotId, there - taken)
      taking -= taken
    }
  }
  return uses
}

/**
 * The Pantry a shopping list counts on: what is free, and what the meals being shopped for hold of
 * the food they need themselves.
 */
export const pantryForMeals = (
  pantry: readonly PantryItem[],
  holds: readonly Hold[],
  meals: readonly ShoppedMeal[]
): readonly PantryItem[] => pantry.flatMap((item) => withStock(item, free(item, holds) + ownUses(item, holds, meals)))

/**
 * What the meals in `slots` need shopped for, and the Pantry as they may draw on it: what is free,
 * and what each holds for itself. `preps` are the MealPreps bought for with them; `slots` then stand
 * as those leave them (`afterPreps`).
 */
export const shopForMeals = (
  slots: readonly MealSlot[],
  recipeOf: RecipeLookup,
  revisionOf: RevisionLookup,
  pantry: readonly PantryItem[],
  holds: readonly Hold[],
  preps: readonly PrepShopping[] = []
) => {
  const meals = [
    ...slots.flatMap((slot) =>
      Option.toArray(mealLines(slot, recipeOf, revisionOf)).map((lines) => ({ slotIds: [slot.id], lines }))
    ),
    ...preps.map(({ lines, states }) => ({ slotIds: [...states.keys()], lines }))
  ]
  const alsoNeeded = preps.flatMap(({ lines }) => lines)
  return {
    ...planShopping(slots, recipeOf, revisionOf, alsoNeeded),
    pantry: pantryForMeals(pantry, holds, meals)
  }
}

/**
 * The reservations a meal may make, in each item's unit with one entry for an item, or the first
 * refusal. `others` are the reservations of the other meals.
 */
export const checkReservations = (
  wanted: readonly ReservationInput[],
  pantry: readonly PantryItem[],
  others: readonly Reservation[]
): Result.Result<readonly Reservation[], ReservationRefusal> => {
  const sums = new Map<PantryItemId, { readonly item: PantryItem; readonly unit: PantryAmount["unit"]; sum: number }>()
  for (const { pantryItemId, amount: asked } of wanted) {
    const item = pantry.find((candidate) => candidate.id === pantryItemId)
    if (item === undefined) {
      return Result.fail(new PantryItemNotFound({ itemId: pantryItemId }))
    }
    const converted = inPantryUnits(asked, item.name)
    if (Result.isFailure(converted)) {
      return Result.fail(converted.failure)
    }
    const { quantity, unit } = converted.success
    const held = item.stock._tag === "Measured" ? Option.some(item.stock.amount.unit) : Option.none()
    if (!Option.contains(held, unit)) {
      return Result.fail(new PantryUnitMismatch({ itemId: item.id, itemName: item.name, unit, itemUnit: held }))
    }
    const before = sums.get(item.id)?.sum ?? 0
    sums.set(item.id, { item, unit, sum: before + inThousandths(quantity) })
  }
  const reservations: Reservation[] = []
  for (const { item, unit, sum } of sums.values()) {
    const left = free(item, others)
    if (sum > left) {
      return Result.fail(
        new PantryAmountNotFree({
          itemId: item.id,
          itemName: item.name,
          free: left > 0 ? Option.some(amount(left, unit)) : Option.none()
        })
      )
    }
    reservations.push({ pantryItemId: item.id, amount: amount(sum, unit) })
  }
  return Result.succeed(reservations)
}

/** The item a reservation can still be taken from or returned to: there, and measured as it was. */
const measuredItem = (pantry: readonly PantryItem[], { pantryItemId, amount: reserved }: Reservation) =>
  pantry.find(
    (item) => item.id === pantryItemId && item.stock._tag === "Measured" && item.stock.amount.unit === reserved.unit
  )

/** What eating a meal takes: each reservation, or what is left of its item when that is less. */
export const takenBy = (reserved: readonly Reservation[], pantry: readonly PantryItem[]) => {
  const taken = reserved.flatMap((reservation) => {
    const item = measuredItem(pantry, reservation)
    if (item === undefined) {
      return []
    }
    const took = amount(Math.min(inThousandths(reservation.amount.quantity), stockOf(item)), reservation.amount.unit)
    return [
      {
        took: { pantryItemId: item.id, amount: took },
        change: PantryChange.cases.Use.make({
          itemId: item.id,
          version: item.version,
          used: PantryUsed.cases.Part.make({ amount: took })
        })
      }
    ]
  })
  return { took: taken.map(({ took }) => took), changes: taken.map(({ change }) => change) }
}

/**
 * What undoing that puts back: changes to the items that are there, and the food of items that are
 * `gone`. Food whose item is measured another way by now stays as it is.
 */
export const putBack = (took: readonly Reservation[], pantry: readonly PantryItem[]) => {
  const changes = took.flatMap((reservation) => {
    const item = measuredItem(pantry, reservation)
    if (item === undefined) {
      return []
    }
    const sum = stockOf(item) + inThousandths(reservation.amount.quantity)
    return [
      PantryChange.cases.Set.make({
        itemId: item.id,
        version: item.version,
        stock: PantryStock.cases.Measured.make({ amount: amount(sum, reservation.amount.unit) })
      })
    ]
  })
  const gone = took.filter((reservation) => !pantry.some((item) => item.id === reservation.pantryItemId))
  return { changes, gone }
}
