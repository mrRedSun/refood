import { Equal } from "effect"
import type { Ingredient, RecipeContent, RecipeStep } from "./Recipe.ts"
import { ingredientKey } from "./Shopping.ts"

/** One difference between two RecipeRevisions, as shown in version history. */
export type RecipeChange =
  | { readonly _tag: "TitleChanged"; readonly before: string; readonly after: string }
  | { readonly _tag: "ServingsChanged"; readonly before: number; readonly after: number }
  | { readonly _tag: "IngredientAdded"; readonly ingredient: Ingredient }
  | { readonly _tag: "IngredientRemoved"; readonly ingredient: Ingredient }
  | { readonly _tag: "IngredientChanged"; readonly before: Ingredient; readonly after: Ingredient }
  | { readonly _tag: "StepsChanged"; readonly before: readonly RecipeStep[]; readonly after: readonly RecipeStep[] }

const sameIngredient = (left: Ingredient, right: Ingredient): boolean =>
  left.name === right.name &&
  Equal.equals(left.amount, right.amount) &&
  Equal.equals(left.confidence, right.confidence) &&
  Equal.equals(left.grams, right.grams) &&
  Equal.equals(left.nutrition, right.nutrition)

const sameSteps = (left: readonly RecipeStep[], right: readonly RecipeStep[]): boolean =>
  left.length === right.length &&
  left.every((step, index) => {
    const other = right[index]
    return step.text === other?.text && Equal.equals(step.timerSeconds, other.timerSeconds)
  })

const byKey = (ingredients: readonly Ingredient[]): Map<string, Ingredient[]> => {
  const groups = new Map<string, Ingredient[]>()
  for (const ingredient of ingredients) {
    const key = ingredientKey(ingredient.name)
    const group = groups.get(key)
    if (group === undefined) {
      groups.set(key, [ingredient])
    } else {
      group.push(ingredient)
    }
  }
  return groups
}

/**
 * What changed from one RecipeRevision's content to another's. Ingredients are matched by name, in
 * any case or spacing. Lines that share a name (sugar for the dough and sugar for the syrup) are
 * paired in order; extra lines on either side are reported as added or removed. The method is
 * compared as a whole, since a Member reads steps in order.
 *
 * The locale is not compared: a translation is cached beside a revision and is not a revision.
 */
export const diffRecipe = (before: RecipeContent, after: RecipeContent): readonly RecipeChange[] => {
  const changes: RecipeChange[] = []
  if (before.title !== after.title) {
    changes.push({ _tag: "TitleChanged", before: before.title, after: after.title })
  }
  if (before.servings !== after.servings) {
    changes.push({ _tag: "ServingsChanged", before: before.servings, after: after.servings })
  }
  const afterGroups = byKey(after.ingredients)
  const paired = new Map<string, number>()
  for (const ingredient of before.ingredients) {
    const key = ingredientKey(ingredient.name)
    const index = paired.get(key) ?? 0
    const match = afterGroups.get(key)?.[index]
    paired.set(key, index + 1)
    if (match === undefined) {
      changes.push({ _tag: "IngredientRemoved", ingredient })
    } else if (!sameIngredient(ingredient, match)) {
      changes.push({ _tag: "IngredientChanged", before: ingredient, after: match })
    }
  }
  for (const [key, group] of afterGroups) {
    for (const ingredient of group.slice(paired.get(key) ?? 0)) {
      changes.push({ _tag: "IngredientAdded", ingredient })
    }
  }
  if (!sameSteps(before.steps, after.steps)) {
    changes.push({ _tag: "StepsChanged", before: before.steps, after: after.steps })
  }
  return changes
}
