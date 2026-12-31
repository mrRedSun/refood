import { Option } from "effect"
import { isKitchenUnit } from "./Measure.ts"
import type { RecipeContent } from "./Recipe.ts"

// The standard every Recipe the chef suggests or saves is held to (docs/ARCHITECTURE.md, "The
// chef's standard"). Imports and Members' own Recipes are not: an import keeps to its source.

/** How far the amounts that go into the steps may sit from the listed total, for rounding. */
const tolerance = 0.02

const usesOf = (content: RecipeContent, index: number) =>
  content.steps.flatMap((step) => (step.uses ?? []).filter((use) => use.ingredient === index))

const ingredientProblems = (content: RecipeContent): readonly string[] =>
  content.ingredients.flatMap((ingredient, index) => {
    const named = `Ingredient "${ingredient.name}"`
    if (Option.isNone(ingredient.amount)) {
      return [`${named} has no amount. State one, even for a pinch (salt 5 g).`]
    }
    const amount = ingredient.amount.value
    if (!isKitchenUnit(amount.unit)) {
      return [`${named} is in ${amount.unit}. Count it in pieces, or give grams for a solid and ml for a liquid.`]
    }
    const uses = usesOf(content, index)
    if (uses.length === 0) {
      return [`${named} is listed, but no step uses it.`]
    }
    if (uses.some((use) => use.amount?.unit !== amount.unit)) {
      return [`Every step that uses "${ingredient.name}" must say how much goes in, in ${amount.unit}.`]
    }
    const used = uses.reduce((sum, use) => sum + (use.amount?.quantity ?? 0), 0)
    return Math.abs(used - amount.quantity) > amount.quantity * tolerance
      ? [
          `The steps use ${String(used)} ${amount.unit} of "${ingredient.name}", but the list has ${String(amount.quantity)} ${amount.unit}.`
        ]
      : []
  })

const stepProblems = (content: RecipeContent): readonly string[] =>
  content.steps.flatMap((step, index) => {
    const missing = [
      ...(step.title === undefined ? ["a short title"] : []),
      ...(step.uses === undefined ? ["what goes in (an empty list when nothing does)"] : []),
      ...(Option.isNone(step.timerSeconds) ? ["its time"] : []),
      ...(step.doneWhen === undefined ? ["how to tell it is done"] : [])
    ]
    return missing.length === 0 ? [] : [`Step ${String(index + 1)} lacks ${missing.join(", ")}.`]
  })

const detailProblems = (content: RecipeContent): readonly string[] => {
  const missing = [
    ...(content.description === undefined ? ["description"] : []),
    ...(content.prepMinutes === undefined ? ["prepMinutes"] : []),
    ...(content.cookMinutes === undefined ? ["cookMinutes"] : []),
    ...(content.totalMinutes === undefined ? ["totalMinutes"] : []),
    ...((content.equipment?.length ?? 0) === 0 ? ["equipment"] : []),
    ...(content.storage === undefined ? ["storage"] : [])
  ]
  return [
    ...(missing.length === 0 ? [] : [`The Recipe lacks: ${missing.join(", ")}.`]),
    ...((content.totalMinutes ?? Number.MAX_SAFE_INTEGER) < Math.max(content.prepMinutes ?? 0, content.cookMinutes ?? 0)
      ? ["totalMinutes is less than the preparation or the cooking time."]
      : []),
    ...(content.ingredients.length === 0 ? ["It has no ingredients."] : []),
    ...(content.steps.length === 0 ? ["It has no steps."] : [])
  ]
}

/** What keeps a Recipe from the chef's standard, written for the model to act on. Empty when nothing does. */
export const chefStandardProblems = (content: RecipeContent): readonly string[] => [
  ...detailProblems(content),
  ...ingredientProblems(content),
  ...stepProblems(content)
]
