import { Equal, Option } from "effect"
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
  | {
      readonly _tag: "DetailChanged"
      readonly detail: RecipeDetail
      readonly before: Option.Option<string>
      readonly after: Option.Option<string>
    }

/** What a Recipe says about itself beside its title, servings, ingredients and method. */
export const recipeDetails = [
  "description",
  "prepMinutes",
  "cookMinutes",
  "totalMinutes",
  "equipment",
  "tips",
  "storage"
] as const
export type RecipeDetail = (typeof recipeDetails)[number]

const detailText = (content: RecipeContent, detail: RecipeDetail): Option.Option<string> =>
  Option.map(Option.fromUndefinedOr(content[detail]), (value) =>
    typeof value === "object" ? value.join("; ") : String(value)
  )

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
 * paired unchanged lines first and then in order; extra lines on either side are reported as
 * added or removed. The method is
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
  const beforeGroups = byKey(before.ingredients)
  const afterGroups = byKey(after.ingredients)
  // Within each name, lines that did not change are paired first, so removing the first of two
  // sugars reads as that one removed, not as the first changed and the second removed. What is
  // left is paired in order, and the rest is added or removed.
  const unmatched = new Map<string, Ingredient[]>()
  for (const [key, group] of afterGroups) {
    unmatched.set(key, [...group])
  }
  const leftBefore = new Map<string, Ingredient[]>()
  for (const [key, group] of beforeGroups) {
    const candidates = unmatched.get(key) ?? []
    const rest: Ingredient[] = []
    for (const ingredient of group) {
      const same = candidates.findIndex((candidate) => Equal.equals(ingredient, candidate))
      if (same === -1) {
        rest.push(ingredient)
      } else {
        candidates.splice(same, 1)
      }
    }
    leftBefore.set(key, rest)
  }
  for (const ingredient of before.ingredients) {
    const key = ingredientKey(ingredient.name)
    const rest = leftBefore.get(key) ?? []
    if (rest[0] !== ingredient) {
      continue
    }
    rest.shift()
    const match = unmatched.get(key)?.shift()
    if (match === undefined) {
      changes.push({ _tag: "IngredientRemoved", ingredient })
    } else {
      changes.push({ _tag: "IngredientChanged", before: ingredient, after: match })
    }
  }
  for (const group of unmatched.values()) {
    for (const ingredient of group) {
      changes.push({ _tag: "IngredientAdded", ingredient })
    }
  }
  for (const detail of recipeDetails) {
    if (!Equal.equals(before[detail], after[detail])) {
      changes.push({
        _tag: "DetailChanged",
        detail,
        before: detailText(before, detail),
        after: detailText(after, detail)
      })
    }
  }
  if (!Equal.equals(before.steps, after.steps)) {
    changes.push({ _tag: "StepsChanged", before: before.steps, after: after.steps })
  }
  return changes
}
