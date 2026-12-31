import { Option } from "effect"
import { isKitchenUnit } from "./Measure.ts"
import type { RecipeContent } from "./Recipe.ts"

// The standard every Recipe the chef suggests or saves is held to (docs/ARCHITECTURE.md, "The
// chef's standard"). Imports and Members' own Recipes are not: an import keeps to its source.

/** How far the amounts that go into the steps may sit from the listed total, for rounding. */
const tolerance = 0.02

/** Which part of the standard a Recipe misses. The names are fit for the log. */
export type ChefRule =
  | "missing-detail"
  | "total-time"
  | "no-ingredients"
  | "no-steps"
  | "no-amount"
  | "unit"
  | "unused-ingredient"
  | "step-amount"
  | "amount-sum"
  | "incomplete-step"

/** One thing to correct, written for the model to act on. */
export interface ChefProblem {
  readonly rule: ChefRule
  readonly message: string
}

const problem = (rule: ChefRule, message: string): ChefProblem => ({ rule, message })

const usesOf = (content: RecipeContent, index: number) =>
  content.steps.flatMap((step) => (step.uses ?? []).filter((use) => use.ingredient === index))

const ingredientProblems = (content: RecipeContent): readonly ChefProblem[] =>
  content.ingredients.flatMap((ingredient, index) => {
    const named = `Ingredient "${ingredient.name}"`
    if (Option.isNone(ingredient.amount)) {
      return [problem("no-amount", `${named} has no amount. State one, even for a pinch (salt 5 g).`)]
    }
    const amount = ingredient.amount.value
    if (!isKitchenUnit(amount.unit)) {
      return [
        problem(
          "unit",
          `${named} is in ${amount.unit}. Count it in pieces, or give grams for a solid and ml for a liquid.`
        )
      ]
    }
    const uses = usesOf(content, index)
    if (uses.length === 0) {
      // A garnish or an extra to serve with may stay out of the method.
      return ingredient.optional === true
        ? []
        : [
            problem(
              "unused-ingredient",
              `${named} is listed, but no step uses it. Put it in the uses of its step: naming it in the text does not replace uses.`
            )
          ]
    }
    if (uses.some((use) => use.amount?.unit !== amount.unit)) {
      return [
        problem(
          "step-amount",
          `Every step that uses "${ingredient.name}" must say how much goes in, in ${amount.unit}.`
        )
      ]
    }
    const used = uses.reduce((sum, use) => sum + (use.amount?.quantity ?? 0), 0)
    return Math.abs(used - amount.quantity) > amount.quantity * tolerance
      ? [
          problem(
            "amount-sum",
            `The steps use ${String(used)} ${amount.unit} of "${ingredient.name}", but the list has ${String(amount.quantity)} ${amount.unit}.`
          )
        ]
      : []
  })

const stepProblems = (content: RecipeContent): readonly ChefProblem[] =>
  content.steps.flatMap((step, index) => {
    const missing = [
      ...(step.title === undefined ? ["a short title"] : []),
      ...(step.uses === undefined ? ["what goes in (an empty list when nothing does)"] : []),
      ...(Option.isNone(step.timerSeconds) ? ["its time"] : []),
      ...(step.doneWhen === undefined ? ["how to tell it is done"] : [])
    ]
    return missing.length === 0
      ? []
      : [problem("incomplete-step", `Step ${String(index + 1)} lacks ${missing.join(", ")}.`)]
  })

const detailProblems = (content: RecipeContent): readonly ChefProblem[] => {
  const missing = [
    ...(content.description === undefined ? ["description"] : []),
    ...(content.prepMinutes === undefined ? ["prepMinutes"] : []),
    ...(content.cookMinutes === undefined ? ["cookMinutes"] : []),
    ...(content.totalMinutes === undefined ? ["totalMinutes"] : []),
    ...((content.equipment?.length ?? 0) === 0 ? ["equipment"] : []),
    ...(content.storage === undefined ? ["storage"] : [])
  ]
  return [
    ...(missing.length === 0 ? [] : [problem("missing-detail", `The Recipe lacks: ${missing.join(", ")}.`)]),
    ...((content.totalMinutes ?? Number.MAX_SAFE_INTEGER) < Math.max(content.prepMinutes ?? 0, content.cookMinutes ?? 0)
      ? [problem("total-time", "totalMinutes is less than the preparation or the cooking time.")]
      : []),
    ...(content.ingredients.length === 0 ? [problem("no-ingredients", "It has no ingredients.")] : []),
    ...(content.steps.length === 0 ? [problem("no-steps", "It has no steps.")] : [])
  ]
}

/** What keeps a Recipe from the chef's standard. Empty when nothing does. */
export const chefStandardProblems = (content: RecipeContent): readonly ChefProblem[] => [
  ...detailProblems(content),
  ...ingredientProblems(content),
  ...stepProblems(content)
]
