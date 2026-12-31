import type { Locale } from "./Locale.ts"
import type { Amount, Unit } from "./Quantity.ts"
import type { RecipeStep } from "./Recipe.ts"

// A step's sentence names an ingredient as `{{n|words}}`: `n` is the position in the step's own
// `uses` and `words` is the ingredient exactly as the sentence needs it, in any case and with any
// article. The amount is never in the sentence: a reader is shown it after the words, from the
// Recipe's data, so it cannot contradict the ingredient list and it follows the servings.

/** A piece of a step's sentence: plain text, or the place where one of its uses is named. */
export type StepPart =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Use"; readonly use: number; readonly words: string }

/** A well-formed reference. The words hold no braces, so a reference never holds another. */
const reference = /\{\{(\d+)\|([^{}]*)\}\}/gu

/** A trace of a reference that was not written correctly. A single brace in a sentence is not one. */
const broken = /\{\{|\}\}|\{\d+\|/u

/** The text a reader gets for what is left between references: its words, without any of the marks. */
const readable = (text: string): string =>
  broken.test(text)
    ? text
        // A reference by something other than a number, such as a name, still has its words.
        .replace(/\{\{[^{}|]*\|([^{}]*)\}\}/gu, "$1")
        .replace(/\{+\s*\d*\s*\|/gu, "")
        .replace(/[{}]/gu, "")
    : text

/**
 * The parts of a step's sentence, in order, with no two Text parts side by side and none empty.
 *
 * A reference that is malformed, names no use of the step, or has blank words becomes text with its
 * words, so braces never reach a reader. Text around a reference is kept exactly.
 */
export const stepParts = (step: RecipeStep): readonly StepPart[] => {
  const uses = step.uses?.length ?? 0
  const parts: StepPart[] = []
  let text = ""
  let end = 0
  const flush = (): void => {
    const shown = readable(text)
    if (shown !== "") {
      parts.push({ _tag: "Text", text: shown })
    }
    text = ""
  }
  for (const match of step.text.matchAll(reference)) {
    const [whole, position = "", words = ""] = match
    text += step.text.slice(end, match.index)
    end = match.index + whole.length
    const use = Number(position)
    if (use < uses && words.trim() !== "") {
      // Braces doubled around a reference belong to it.
      text = text.replace(/\{+$/u, "")
      flush()
      parts.push({ _tag: "Use", use, words })
      end += /^\}*/u.exec(step.text.slice(end))?.[0].length ?? 0
    } else {
      text += words
    }
  }
  text += step.text.slice(end)
  flush()
  return parts
}

/** A reference in its stored form. */
export const stepReference = (use: number, words: string): string => `{{${String(use)}|${words}}}`

/** The step's sentence without amounts or marks: every reference reads as its words. */
export const stepWords = (step: RecipeStep): string =>
  stepParts(step)
    .map((part) => (part._tag === "Text" ? part.text : part.words))
    .join("")

type Forms = Partial<Record<Intl.LDMLPluralRule, string>> & { readonly other: string }

const only = (other: string): Forms => ({ other })

// Written as the ingredient list writes them.
const unitWords: Record<Locale, Record<Unit, Forms>> = {
  en: {
    g: only("g"),
    kg: only("kg"),
    ml: only("ml"),
    l: only("l"),
    tsp: only("tsp"),
    tbsp: only("tbsp"),
    cup: { one: "cup", other: "cups" },
    glass: { one: "glass", other: "glasses" },
    piece: { one: "pc", other: "pcs" }
  },
  uk: {
    g: only("г"),
    kg: only("кг"),
    ml: only("мл"),
    l: only("л"),
    tsp: only("ч. л."),
    tbsp: only("ст. л."),
    cup: { one: "чашка", few: "чашки", many: "чашок", other: "чашки" },
    glass: { one: "склянка", few: "склянки", many: "склянок", other: "склянки" },
    piece: only("шт.")
  }
}

const amountText = (amount: Amount, locale: Locale): string => {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount.quantity)
  const forms = unitWords[locale][amount.unit]
  return `${number} ${forms[new Intl.PluralRules(locale).select(amount.quantity)] ?? forms.other}`
}

/**
 * The step's sentence as plain text, with each used ingredient's amount in brackets after its words,
 * the first time the sentence names it: what every reader other than a web screen is shown. `locale`
 * is the language the sentence is written in. For another number of servings, scale the Recipe first
 * (`scaleRecipe`).
 */
/**
 * What follows an amount in a sentence. An amount that ends in an abbreviation's full stop, such as
 * "2 шт.", takes the sentence's own with it.
 */
export const afterAmount = (amount: string, rest: string): string =>
  amount.endsWith(".") ? rest.replace(/^\.(?!\.)/u, "") : rest

export const stepSentence = (step: RecipeStep, locale: Locale): string => {
  const shown = new Set<number>()
  return stepParts(step)
    .map((part) => {
      if (part._tag === "Text") {
        return part.text
      }
      const amount = step.uses?.[part.use]?.amount
      if (amount === undefined || shown.has(part.use)) {
        return part.words
      }
      shown.add(part.use)
      return `${part.words} (${amountText(amount, locale)})`
    })
    .join("")
}

/**
 * A translated sentence with only the references its source has: a translator may drop one, which
 * leaves its words, but cannot add one.
 */
export const keptReferences = (translated: string, source: RecipeStep): string => {
  if (!/[{}]/u.test(translated)) {
    return translated
  }
  const named = new Set(stepParts(source).flatMap((part) => (part._tag === "Use" ? [part.use] : [])))
  return stepParts({ ...source, text: translated })
    .map((part) => {
      if (part._tag === "Text") {
        return part.text
      }
      return named.has(part.use) ? stepReference(part.use, part.words) : part.words
    })
    .join("")
}
