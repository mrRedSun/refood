import { Schema } from "effect"
import { PantryItemId, RecipeRevisionId } from "./Ids.ts"
import { PantryAmount } from "./Pantry.ts"
import { Amount } from "./Quantity.ts"
import { RecipeOrigin, RecipeStep, ShortText } from "./Recipe.ts"

// How far a planned meal's food has come, and what of the Pantry is set aside for it. The words of a
// finishing guide and a reheating note are written by people and models: data, never instructions.

/** The short guide that finishes a prepped meal, in a Recipe step's shape. */
export const FinishingSteps = Schema.Array(RecipeStep).check(Schema.isMinLength(1), Schema.isMaxLength(30))

const reheat = Schema.OptionFromNullOr(ShortText)

/** Finishing steps use an ingredient their Recipe does not list. */
export class UnknownIngredient extends Schema.TaggedError<UnknownIngredient>()(
  "UnknownIngredient",
  { ingredient: Schema.Int, ingredients: Schema.Int },
  { httpApiStatus: 422 }
) {}

/**
 * A meal's state as a writer states it. The `uses` of finishing steps name ingredients of the
 * Recipe and their amounts for its own servings, as the Recipe's steps do.
 */
export const MealStateInput = Schema.TaggedUnion({
  Uncooked: {},
  Prepped: { steps: FinishingSteps },
  Cooked: { reheat }
})
export type MealStateInput = typeof MealStateInput.Type

/**
 * A meal's state as it is kept. `Prepped` food needs its finishing steps, which were written for one
 * RecipeRevision, so a later change to the Recipe leaves them right. `Cooked` food only needs
 * reheating. `origin` says where the words came from.
 */
export const MealState = Schema.TaggedUnion({
  Uncooked: {},
  Prepped: { steps: FinishingSteps, revisionId: RecipeRevisionId, origin: RecipeOrigin },
  Cooked: { reheat, origin: RecipeOrigin }
})
export type MealState = typeof MealState.Type

export const uncooked: MealState = MealState.cases.Uncooked.make({})

/** An amount of one PantryItem that a meal holds, in the item's own unit. */
export const Reservation = Schema.Struct({ pantryItemId: PantryItemId, amount: PantryAmount })
export type Reservation = typeof Reservation.Type

export const maxReservations = 20

export const Reservations = Schema.Array(Reservation).check(Schema.isMaxLength(maxReservations))

/** What a meal holds once `added` is set aside for it as well. Past the limit, what it held before gives way. */
export const withReserved = (held: readonly Reservation[], added: readonly Reservation[]): readonly Reservation[] =>
  [...added, ...held].slice(0, maxReservations)

/** A reservation as a writer states it, in any unit. */
export const ReservationInput = Schema.Struct({ pantryItemId: PantryItemId, amount: Amount })
export type ReservationInput = typeof ReservationInput.Type
