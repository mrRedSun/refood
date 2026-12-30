import { Option } from "effect"
import { PositiveQuantity } from "./Quantity.ts"
import type { Ingredient, RecipeContent, Servings } from "./Recipe.ts"

const scaleIngredient = (ingredient: Ingredient, factor: number): Ingredient => ({
  ...ingredient,
  amount: Option.map(ingredient.amount, (amount) => ({
    ...amount,
    quantity: PositiveQuantity.make(amount.quantity * factor)
  })),
  grams: Option.map(ingredient.grams, (grams) => PositiveQuantity.make(grams * factor))
})

/**
 * The Recipe's content for another number of servings. Amounts and weights scale in proportion;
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
    ingredients: content.ingredients.map((ingredient) => scaleIngredient(ingredient, factor))
  }
}
