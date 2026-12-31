import { Amount, RecipeContent, Servings, type Ingredient, type Locale, type Unit } from "@refood/domain"
import { Option, Schema } from "effect"

/** The manual editor's fields as typed, with the ingredient each line started from. */
export interface IngredientDraft {
  readonly key: number
  readonly name: string
  readonly quantity: string
  readonly unit: Unit | ""
  readonly original: Option.Option<Ingredient>
}

export interface StepDraft {
  readonly key: number
  readonly text: string
  readonly minutes: string
  /** The step's timer as stored, kept when its minutes field is left alone. */
  readonly original: Option.Option<number>
}

export interface RecipeDraft {
  readonly title: string
  readonly locale: Locale
  readonly servings: string
  readonly ingredients: readonly IngredientDraft[]
  readonly steps: readonly StepDraft[]
}

export const emptyIngredient = (key: number): IngredientDraft => ({
  key,
  name: "",
  quantity: "",
  unit: "g",
  original: Option.none()
})

export const emptyStep = (key: number): StepDraft => ({ key, text: "", minutes: "", original: Option.none() })

export const emptyDraft = (locale: Locale): RecipeDraft => ({
  title: "",
  locale,
  servings: "2",
  ingredients: [emptyIngredient(0)],
  steps: [emptyStep(1)]
})

const minutesText = (seconds: number): string => String(Math.ceil(seconds / 60))

export const draftOf = (content: RecipeContent): RecipeDraft => ({
  title: content.title,
  locale: content.locale,
  servings: String(content.servings),
  ingredients: content.ingredients.map((ingredient, index) => ({
    key: index,
    name: ingredient.name,
    quantity: Option.match(ingredient.amount, { onNone: () => "", onSome: (a) => String(a.quantity) }),
    unit: Option.match(ingredient.amount, { onNone: () => "", onSome: (a) => a.unit }),
    original: Option.some(ingredient)
  })),
  steps: content.steps.map((step, index) => ({
    key: content.ingredients.length + index,
    text: step.text,
    minutes: Option.match(step.timerSeconds, { onNone: () => "", onSome: minutesText }),
    original: step.timerSeconds
  }))
})

export type DraftProblem =
  | { readonly _tag: "Title" }
  | { readonly _tag: "Servings" }
  | { readonly _tag: "IngredientName"; readonly position: number }
  | { readonly _tag: "Amount"; readonly position: number }
  | { readonly _tag: "StepText"; readonly position: number }
  | { readonly _tag: "Timer"; readonly position: number }

export type ParsedDraft =
  | { readonly _tag: "Valid"; readonly content: RecipeContent }
  | { readonly _tag: "Invalid"; readonly problem: DraftProblem }

const decodeAmount = Schema.decodeUnknownOption(Amount)
const decodeContent = Schema.decodeUnknownOption(Schema.toType(RecipeContent))

const numberOf = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", ".")))

/**
 * One ingredient line. A line whose amount the Member did not touch keeps its confidence; a changed
 * amount is the Member's own word and carries none, and its stored weight no longer applies.
 */
const parseIngredient = (draft: IngredientDraft): Option.Option<Ingredient> | "badAmount" => {
  const name = draft.name.trim()
  let amount: Ingredient["amount"] = Option.none()
  if (draft.quantity.trim() !== "" || draft.unit !== "") {
    if (draft.quantity.trim() === "" && Option.exists(draft.original, (o) => Option.isNone(o.amount))) {
      amount = Option.none()
    } else {
      const parsed = decodeAmount({ quantity: numberOf(draft.quantity), unit: draft.unit })
      if (Option.isNone(parsed)) return "badAmount"
      amount = parsed
    }
  }
  if (name === "") return Option.none()
  const sameName = Option.filter(draft.original, (original) => original.name === name)
  const kept = Option.filter(sameName, (original) =>
    Option.match(original.amount, {
      onNone: () => Option.isNone(amount),
      onSome: (before) =>
        Option.exists(amount, (after) => after.quantity === before.quantity && after.unit === before.unit)
    })
  )
  return Option.some({
    name,
    amount,
    confidence: Option.flatMap(kept, (original) => original.confidence),
    grams: Option.flatMap(kept, (original) => original.grams),
    nutrition: Option.flatMap(sameName, (original) => original.nutrition)
  })
}

const invalid = (problem: DraftProblem): ParsedDraft => ({ _tag: "Invalid", problem })

/** Turns the typed fields into content, or names the first field to fix. Blank lines are dropped. */
export const parseDraft = (draft: RecipeDraft): ParsedDraft => {
  const title = draft.title.trim()
  if (title === "" || title.length > 200) return invalid({ _tag: "Title" })
  const servings = Schema.decodeUnknownOption(Servings)(numberOf(draft.servings))
  if (Option.isNone(servings)) return invalid({ _tag: "Servings" })

  const ingredients: Ingredient[] = []
  for (const [index, line] of draft.ingredients.entries()) {
    const position = index + 1
    if (line.name.trim() === "" && line.quantity.trim() === "") continue
    const parsed = parseIngredient(line)
    if (parsed === "badAmount") return invalid({ _tag: "Amount", position })
    if (Option.isNone(parsed)) return invalid({ _tag: "IngredientName", position })
    ingredients.push(parsed.value)
  }

  const steps: RecipeContent["steps"][number][] = []
  for (const [index, step] of draft.steps.entries()) {
    const position = index + 1
    const text = step.text.trim()
    const minutes = step.minutes.trim()
    if (text === "" && minutes === "") continue
    if (text === "") return invalid({ _tag: "StepText", position })
    const untouched = Option.exists(step.original, (seconds) => minutesText(seconds) === minutes)
    let timerSeconds: Option.Option<number> = untouched ? step.original : Option.none()
    if (!untouched && minutes !== "") {
      const value = numberOf(minutes)
      if (!Number.isInteger(value) || value <= 0) return invalid({ _tag: "Timer", position })
      timerSeconds = Option.some(value * 60)
    }
    steps.push({ text, timerSeconds })
  }

  return Option.match(decodeContent({ title, locale: draft.locale, servings: servings.value, ingredients, steps }), {
    // The only limits not checked above are the lengths of a name and a step's text.
    onNone: () => invalid({ _tag: "Title" }),
    onSome: (content): ParsedDraft => ({ _tag: "Valid", content })
  })
}
