import { diffRecipe, type Heat, type Ingredient, type Locale, type RecipeContent, stepSentence } from "@refood/domain"
import { formatClock } from "@refood/ui"
import { Option } from "effect"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import type { RecipePhoto } from "../api/RecipeApi.ts"
import { amountText, confidenceText, formatAmount } from "./amounts.ts"

export interface DiffLine {
  readonly kind: "added" | "removed"
  readonly text: string
}

const ingredientLine = (t: Dictionary, locale: Locale, ingredient: Ingredient): string => {
  const mark = Option.match(ingredient.confidence, {
    onNone: () => "",
    onSome: (confidence) => ` (${confidenceText(t, confidence).label})`
  })
  const words = t.kitchen.history
  const asides = [
    ...(ingredient.group === undefined ? [] : [ingredient.group]),
    ...(ingredient.note === undefined ? [] : [ingredient.note]),
    ...(ingredient.optional === true ? [words.optional] : []),
    ...(ingredient.substitutes === undefined ? [] : [words.substitutes(ingredient.substitutes.join(", "))]),
    ...(ingredient.asWritten === undefined ? [] : [words.asWritten(ingredient.asWritten)])
  ]
  const aside = asides.length === 0 ? "" : `, ${asides.join("; ")}`
  return `${ingredient.name}: ${amountText(t, locale, ingredient)}${aside}${mark}`
}

const heatText = (t: Dictionary, heat: Heat): string =>
  heat._tag === "Hob" ? t.kitchen.history.hob[heat.level] : t.kitchen.history.oven(heat.celsius)

const stepLines = (t: Dictionary, locale: Locale, content: RecipeContent): readonly string[] => {
  const words = t.kitchen.history
  const { ingredients } = content
  return content.steps.map((step, index) => {
    const sentence = stepSentence(step, content.locale)
    const line = words.stepLine(index + 1, step.title === undefined ? sentence : `${step.title}. ${sentence}`)
    const uses = (step.uses ?? []).map((use) => {
      const name = ingredients[use.ingredient]?.name ?? ""
      return use.amount === undefined ? name : `${name} ${formatAmount(t, locale, use.amount)}`
    })
    const asides = [
      ...Option.match(step.timerSeconds, {
        onNone: () => [],
        onSome: (seconds) => [words.timerLine(formatClock(seconds * 1000))]
      }),
      ...(step.heat === undefined ? [] : [heatText(t, step.heat)]),
      ...(uses.length === 0 ? [] : [words.uses(uses.join(", "))]),
      ...(step.doneWhen === undefined ? [] : [words.doneWhen(step.doneWhen)]),
      ...(step.why === undefined ? [] : [words.why(step.why)])
    ]
    return asides.length === 0 ? line : `${line} (${asides.join("; ")})`
  })
}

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

/**
 * Whether two revisions show different pictures. A stored image has one address, so the address
 * names the picture.
 */
export const photoChanged = (before: Option.Option<RecipePhoto>, after: Option.Option<RecipePhoto>): boolean =>
  Option.getOrUndefined(before)?.url !== Option.getOrUndefined(after)?.url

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
      case "DetailChanged": {
        const line = (value: string) => `${words.details[change.detail]}: ${value}`
        return [
          ...Option.toArray(Option.map(change.before, (value) => removed(line(value)))),
          ...Option.toArray(Option.map(change.after, (value) => added(line(value))))
        ]
      }
      case "StepsChanged":
        return lineDiff(stepLines(t, locale, before), stepLines(t, locale, after))
    }
  })
