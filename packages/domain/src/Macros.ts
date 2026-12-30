import { Option } from "effect"
import type { NutritionPer100g } from "./Nutrition.ts"
import { dimensionOf, toBase } from "./Quantity.ts"
import type { Ingredient, RecipeContent } from "./Recipe.ts"

/** Energy and macronutrients of an actual amount of food. */
export interface NutritionTotals {
  readonly kcal: number
  readonly proteinG: number
  readonly fatG: number
  readonly carbsG: number
}

/**
 * A total computed from ingredients. `missing` names the ingredients that could not be counted,
 * because they lack nutrition data or a weight; a total with any missing is partial and is shown
 * as partial.
 */
export interface MacroTotal {
  readonly totals: NutritionTotals
  readonly missing: readonly string[]
}

export const zeroTotals: NutritionTotals = { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }

export const addTotals = (left: NutritionTotals, right: NutritionTotals): NutritionTotals => ({
  kcal: left.kcal + right.kcal,
  proteinG: left.proteinG + right.proteinG,
  fatG: left.fatG + right.fatG,
  carbsG: left.carbsG + right.carbsG
})

export const scaleTotals = (totals: NutritionTotals, factor: number): NutritionTotals => ({
  kcal: totals.kcal * factor,
  proteinG: totals.proteinG * factor,
  fatG: totals.fatG * factor,
  carbsG: totals.carbsG * factor
})

const ofWeight = (nutrition: NutritionPer100g, grams: number): NutritionTotals => scaleTotals(nutrition, grams / 100)

/**
 * The weight an ingredient line stands for: its amount when that is a mass, otherwise the weight
 * stored with it. A volume is not turned into grams, since that needs a density.
 */
export const ingredientGrams = (ingredient: Ingredient): Option.Option<number> => {
  const fromAmount = Option.flatMap(ingredient.amount, (amount) =>
    dimensionOf(amount.unit) === "mass" ? Option.some(toBase(amount).quantity) : Option.none()
  )
  return Option.orElse(fromAmount, () => ingredient.grams)
}

/** The nutrition of one ingredient line, or none when it has no nutrition data or no weight. */
export const ingredientTotals = (ingredient: Ingredient): Option.Option<NutritionTotals> =>
  Option.flatMap(ingredient.nutrition, (nutrition) =>
    Option.map(ingredientGrams(ingredient), (grams) => ofWeight(nutrition, grams))
  )

/** Adds totals that may each be partial, keeping every missing ingredient. */
export const combine = (parts: readonly MacroTotal[]): MacroTotal => ({
  totals: parts.reduce((sum, part) => addTotals(sum, part.totals), zeroTotals),
  missing: parts.flatMap((part) => part.missing)
})

/** The whole Recipe's nutrition, computed from its ingredients. */
export const recipeTotal = (content: RecipeContent): MacroTotal =>
  combine(
    content.ingredients.map((ingredient) =>
      Option.match(ingredientTotals(ingredient), {
        onNone: () => ({ totals: zeroTotals, missing: [ingredient.name] }),
        onSome: (totals) => ({ totals, missing: [] })
      })
    )
  )

/** The nutrition of one serving, or of `servings` servings, of a Recipe. */
export const servingTotal = (content: RecipeContent, servings = 1): MacroTotal => {
  const whole = recipeTotal(content)
  return { totals: scaleTotals(whole.totals, servings / content.servings), missing: whole.missing }
}

export const isPartial = (total: MacroTotal): boolean => total.missing.length > 0
