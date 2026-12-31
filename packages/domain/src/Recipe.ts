import { Schema } from "effect"
import { Confidence } from "./Confidence.ts"
import { Locale } from "./Locale.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import { Amount, PositiveQuantity } from "./Quantity.ts"

const Name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200))

/**
 * One ingredient line of a Recipe.
 *
 * - `amount` is none for "salt to taste".
 * - `confidence` is none when a page stated the amount or a Member typed it.
 * - `grams` is the weight the amount stands for, needed when the amount is not a mass (2 eggs) and
 *   the ingredient has nutrition. Without it the ingredient cannot be counted in a macro total. It
 *   has the same bounds as a typed quantity.
 */
export const Ingredient = Schema.Struct({
  name: Name,
  amount: Schema.OptionFromNullOr(Amount),
  confidence: Schema.OptionFromNullOr(Confidence),
  grams: Schema.OptionFromNullOr(PositiveQuantity.check(Schema.isBetween({ minimum: 0.001, maximum: 1_000_000 }))),
  nutrition: Schema.OptionFromNullOr(NutritionPer100g)
})
export type Ingredient = typeof Ingredient.Type

/** One step of a method, with an optional timer a CookingSession can start inline. */
export const RecipeStep = Schema.Struct({
  text: Schema.NonEmptyString.check(Schema.isMaxLength(4000)),
  timerSeconds: Schema.OptionFromNullOr(Schema.Int.check(Schema.isGreaterThan(0)))
})
export type RecipeStep = typeof RecipeStep.Type

/** How many servings a Recipe makes. */
export const Servings = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })).pipe(Schema.brand("Servings"))
export type Servings = typeof Servings.Type

/**
 * The content of one RecipeRevision, written in its canonical language. A reader in the other
 * language gets a cached translation of the text fields; amounts, units and ids stay structured.
 */
export const RecipeContent = Schema.Struct({
  title: Name,
  locale: Locale,
  servings: Servings,
  ingredients: Schema.Array(Ingredient),
  steps: Schema.Array(RecipeStep)
})
export type RecipeContent = typeof RecipeContent.Type
