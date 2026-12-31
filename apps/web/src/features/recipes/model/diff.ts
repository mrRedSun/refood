import { diffRecipe, type Ingredient, type Locale, type RecipeContent, type RecipeStep } from "@refood/domain"
import { formatClock } from "@refood/ui"
import { Option } from "effect"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { amountText, confidenceText } from "./amounts.ts"

export interface DiffLine {
  readonly kind: "added" | "removed"
  readonly text: string
}

const ingredientLine = (t: Dictionary, locale: Locale, ingredient: Ingredient): string => {
  const mark = Option.match(ingredient.confidence, {
    onNone: () => "",
    onSome: (confidence) => ` (${confidenceText(t, confidence).label})`
  })
  return `${ingredient.name}: ${amountText(t, locale, ingredient)}${mark}`
}

const stepLines = (t: Dictionary, steps: readonly RecipeStep[]): readonly string[] =>
  steps.map((step, index) => {
    const line = t.kitchen.history.stepLine(index + 1, step.text)
    return Option.match(step.timerSeconds, {
      onNone: () => line,
      onSome: (seconds) => `${line} (${t.kitchen.history.timerLine(formatClock(seconds * 1000))})`
    })
  })

/** Lines only one side has, keeping the longest run both share out of the diff. */
export const lineDiff = (before: readonly string[], after: readonly string[]): readonly DiffLine[] => {
  const common: number[][] = Array.from({ length: before.length + 1 }, () =>
    Array.from({ length: after.length + 1 }, () => 0)
  )
  const at = (i: number, j: number): number => common[i]?.[j] ?? 0
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const row = common[i]
      if (row !== undefined) {
        row[j] = before[i] === after[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
      }
    }
  }
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    const left = before[i]
    const right = after[j]
    if (left !== undefined && left === right) {
      i += 1
      j += 1
    } else if (left !== undefined && (right === undefined || at(i + 1, j) >= at(i, j + 1))) {
      lines.push({ kind: "removed", text: left })
      i += 1
    } else if (right !== undefined) {
      lines.push({ kind: "added", text: right })
      j += 1
    }
  }
  return lines
}

/** The domain's revision diff as the lines a Member reads. */
export const revisionLines = (
  t: Dictionary,
  locale: Locale,
  before: RecipeContent,
  after: RecipeContent
): readonly DiffLine[] =>
  diffRecipe(before, after).flatMap((change): readonly DiffLine[] => {
    const words = t.kitchen.history
    const removed = (text: string): DiffLine => ({ kind: "removed", text })
    const added = (text: string): DiffLine => ({ kind: "added", text })
    switch (change._tag) {
      case "TitleChanged":
        return [removed(words.titleLine(change.before)), added(words.titleLine(change.after))]
      case "ServingsChanged":
        return [removed(words.servingsLine(change.before)), added(words.servingsLine(change.after))]
      case "IngredientAdded":
        return [added(ingredientLine(t, locale, change.ingredient))]
      case "IngredientRemoved":
        return [removed(ingredientLine(t, locale, change.ingredient))]
      case "IngredientChanged":
        return [removed(ingredientLine(t, locale, change.before)), added(ingredientLine(t, locale, change.after))]
      case "StepsChanged":
        return lineDiff(stepLines(t, change.before), stepLines(t, change.after))
    }
  })
