import { Option } from "effect"
import { type Amount, PositiveQuantity } from "./Quantity.ts"
import type { Ingredient, RecipeContent, RecipeStep, Servings } from "./Recipe.ts"

const scaleAmount = (amount: Amount, factor: number): Amount => ({
  ...amount,
  quantity: PositiveQuantity.make(amount.quantity * factor)
})

const scaleIngredient = (ingredient: Ingredient, factor: number): Ingredient => {
  // The source's words name the amount as it was, so they are dropped with it.
  const { asWritten: _, ...rest } = ingredient
  return {
    ...rest,
    amount: Option.map(ingredient.amount, (amount) => scaleAmount(amount, factor)),
    grams: Option.map(ingredient.grams, (grams) => PositiveQuantity.make(grams * factor))
  }
}

const scaleStep = (step: RecipeStep, factor: number): RecipeStep =>
  step.uses === undefined
    ? step
    : {
        ...step,
        uses: step.uses.map((use) =>
          use.amount === undefined ? use : { ...use, amount: scaleAmount(use.amount, factor) }
        )
      }

/**
 * The Recipe's content for another number of servings. Amounts and weights scale in proportion, in
 * the steps too;
 * ingredients without an amount ("salt to taste") stay as they are, and so do confidence values,
 * since scaling does not make an estimate any more or less certain.
 */
export const scaleRecipe = (content: RecipeContent, servings: Servings): RecipeContent => {
  if (servings === content.servings) {
    return content
  }
  const factor = servings / content.servings
  return {
    ...content,
    servings,
    ingredients: content.ingredients.map((ingredient) => scaleIngredient(ingredient, factor)),
    steps: content.steps.map((step) => scaleStep(step, factor))
  }
}
