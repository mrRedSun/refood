import { Option, Schema } from "effect"
import type { NutritionPer100g } from "./Nutrition.ts"
import { dimensionOf, PositiveQuantity, toBase } from "./Quantity.ts"
import type { Ingredient, RecipeContent } from "./Recipe.ts"

const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** Energy and macronutrients of an actual amount of food. */
export const NutritionTotals = Schema.Struct({
  kcal: NonNegative,
  proteinG: NonNegative,
  fatG: NonNegative,
  carbsG: NonNegative
})
export type NutritionTotals = typeof NutritionTotals.Type

/**
 * A total computed from ingredients. A `Partial` total names the ingredients it could not count,
 * because they lack nutrition data or a weight, so no screen can show it as complete.
 */
export const MacroTotal = Schema.TaggedUnion({
  Complete: { totals: NutritionTotals },
  Partial: { totals: NutritionTotals, missing: Schema.NonEmptyArray(Schema.String) }
})
export type MacroTotal = typeof MacroTotal.Type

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

const totalOf = (totals: NutritionTotals, missing: readonly string[]): MacroTotal => {
  const [first, ...rest] = missing
  return first === undefined
    ? MacroTotal.cases.Complete.make({ totals })
    : MacroTotal.cases.Partial.make({ totals, missing: [first, ...rest] })
}

const missingOf = (total: MacroTotal): readonly string[] => (total._tag === "Partial" ? total.missing : [])

/** Adds totals that may each be partial, keeping every missing ingredient. */
export const combine = (parts: readonly MacroTotal[]): MacroTotal =>
  totalOf(
    parts.reduce((sum, part) => addTotals(sum, part.totals), zeroTotals),
    parts.flatMap(missingOf)
  )

/** The whole Recipe's nutrition, computed from its ingredients. */
export const recipeTotal = (content: RecipeContent): MacroTotal => {
  const counted = content.ingredients.map((ingredient) => ({ ingredient, totals: ingredientTotals(ingredient) }))
  return totalOf(
    counted.reduce(
      (sum, line) =>
        addTotals(
          sum,
          Option.getOrElse(line.totals, () => zeroTotals)
        ),
      zeroTotals
    ),
    counted.filter((line) => Option.isNone(line.totals)).map((line) => line.ingredient.name)
  )
}

const oneServing = PositiveQuantity.make(1)

/**
 * The nutrition computed from a Recipe's ingredients for one serving, or for `servings` servings
 * (which may be a fraction). It ignores a Member's override, so a plan or a day rolls up with
 * `servingMacros`, which applies it.
 */
export const servingTotal = (content: RecipeContent, servings: PositiveQuantity = oneServing): MacroTotal => {
  const whole = recipeTotal(content)
  return totalOf(scaleTotals(whole.totals, servings / content.servings), missingOf(whole))
}

/**
 * The nutrition of a whole Recipe as Members see it: a Member's override replaces the total
 * computed from ingredients, and is complete by definition.
 */
export const recipeMacros = (content: RecipeContent, override: Option.Option<NutritionTotals>): MacroTotal =>
  Option.match(override, {
    onNone: () => recipeTotal(content),
    onSome: (totals) => MacroTotal.cases.Complete.make({ totals })
  })

/** The nutrition of `servings` servings, using a Member's override when there is one. */
export const servingMacros = (
  content: RecipeContent,
  override: Option.Option<NutritionTotals>,
  servings: PositiveQuantity = oneServing
): MacroTotal => {
  const whole = recipeMacros(content, override)
  return totalOf(scaleTotals(whole.totals, servings / content.servings), missingOf(whole))
}
