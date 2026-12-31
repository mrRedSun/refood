import {
  Amount,
  RecipeContent,
  type RecipeDetail,
  recipeDetails,
  type RecipeStep,
  Servings,
  type Ingredient,
  type Locale,
  type Unit
} from "@refood/domain"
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
  /** The step as stored: its timer is kept when the minutes field is left alone, the rest always. */
  readonly original: Option.Option<RecipeStep>
}

/** What a Recipe says about itself that the editor has no fields for, and hands back as it was. */
export type KeptDetails = Pick<RecipeContent, RecipeDetail>

const detailsOf = (content: RecipeContent): KeptDetails =>
  Object.fromEntries(recipeDetails.flatMap((key) => (content[key] === undefined ? [] : [[key, content[key]]])))

export interface RecipeDraft {
  readonly title: string
  readonly locale: Locale
  readonly servings: string
  readonly ingredients: readonly IngredientDraft[]
  readonly steps: readonly StepDraft[]
  readonly details: KeptDetails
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
  steps: [emptyStep(1)],
  details: {}
})

const minutesText = (seconds: number): string => String(Math.ceil(seconds / 60))

export const draftOf = (content: RecipeContent): RecipeDraft => ({
  title: content.title,
  locale: content.locale,
  servings: String(content.servings),
  details: detailsOf(content),
  // A saved line's key is its position in the revision, which its steps refer to.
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
    original: Option.some(step)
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
  const asides = Option.match(draft.original, {
    onNone: () => ({}),
    onSome: ({ group, note, optional, substitutes }) => ({
      ...(group === undefined ? {} : { group }),
      ...(note === undefined ? {} : { note }),
      ...(optional === undefined ? {} : { optional }),
      ...(substitutes === undefined ? {} : { substitutes })
    })
  })
  // The source's words stand beside the amount they gave, and no other.
  const asWritten = Option.getOrUndefined(kept)?.asWritten
  return Option.some({
    ...asides,
    ...(asWritten === undefined ? {} : { asWritten }),
    name,
    amount,
    confidence: Option.flatMap(kept, (original) => original.confidence),
    grams: Option.flatMap(kept, (original) => original.grams),
    nutrition: Option.flatMap(sameName, (original) => original.nutrition)
  })
}

/** Where a saved ingredient line now sits, and whether its amount is still the saved one. */
interface Moved {
  readonly to: number
  readonly sameAmount: boolean
}

const sameAmount = (before: Ingredient["amount"], after: Ingredient["amount"]): boolean =>
  Option.match(before, {
    onNone: () => Option.isNone(after),
    onSome: (amount) =>
      Option.exists(after, (next) => next.quantity === amount.quantity && next.unit === amount.unit)
  })

/**
 * The saved step's title, heat, doneness sign and uses. A use follows its ingredient to the line's
 * new place, goes with a removed line, and loses its amount when the line's amount was retyped.
 */
const carried = (original: RecipeStep, moves: ReadonlyMap<number, Moved>) => {
  const { doneWhen, heat, title, uses } = original
  return {
    ...(title === undefined ? {} : { title }),
    ...(heat === undefined ? {} : { heat }),
    ...(doneWhen === undefined ? {} : { doneWhen }),
    ...(uses === undefined
      ? {}
      : {
          uses: uses.flatMap((use) => {
            const moved = moves.get(use.ingredient)
            if (moved === undefined) return []
            return [
              moved.sameAmount && use.amount !== undefined
                ? { ingredient: moved.to, amount: use.amount }
                : { ingredient: moved.to }
            ]
          })
        })
  }
}

const invalid = (problem: DraftProblem): ParsedDraft => ({ _tag: "Invalid", problem })

/** Turns the typed fields into content, or names the first field to fix. Blank lines are dropped. */
export const parseDraft = (draft: RecipeDraft): ParsedDraft => {
  const title = draft.title.trim()
  if (title === "" || title.length > 200) return invalid({ _tag: "Title" })
  const servings = Schema.decodeUnknownOption(Servings)(numberOf(draft.servings))
  if (Option.isNone(servings)) return invalid({ _tag: "Servings" })

  const ingredients: Ingredient[] = []
  const moves = new Map<number, Moved>()
  for (const [index, line] of draft.ingredients.entries()) {
    const position = index + 1
    if (line.name.trim() === "" && line.quantity.trim() === "") continue
    const parsed = parseIngredient(line)
    if (parsed === "badAmount") return invalid({ _tag: "Amount", position })
    if (Option.isNone(parsed)) return invalid({ _tag: "IngredientName", position })
    if (Option.isSome(line.original)) {
      moves.set(line.key, {
        to: ingredients.length,
        sameAmount: sameAmount(line.original.value.amount, parsed.value.amount)
      })
    }
    ingredients.push(parsed.value)
  }

  const steps: RecipeContent["steps"][number][] = []
  for (const [index, step] of draft.steps.entries()) {
    const position = index + 1
    const text = step.text.trim()
    const minutes = step.minutes.trim()
    if (text === "" && minutes === "") continue
    if (text === "") return invalid({ _tag: "StepText", position })
    const timer = Option.flatMap(step.original, (original) => original.timerSeconds)
    const untouched = Option.exists(timer, (seconds) => minutesText(seconds) === minutes)
    let timerSeconds: Option.Option<number> = untouched ? timer : Option.none()
    if (!untouched && minutes !== "") {
      const value = numberOf(minutes)
      if (!Number.isInteger(value) || value <= 0) return invalid({ _tag: "Timer", position })
      timerSeconds = Option.some(value * 60)
    }
    steps.push({
      ...Option.match(step.original, { onNone: () => ({}), onSome: (original) => carried(original, moves) }),
      text,
      timerSeconds
    })
  }

  const content = {
    ...draft.details,
    title,
    locale: draft.locale,
    servings: servings.value,
    ingredients,
    steps
  }
  return Option.match(decodeContent(content), {
    // The only limits not checked above are the lengths of a name and a step's text.
    onNone: () => invalid({ _tag: "Title" }),
    onSome: (content): ParsedDraft => ({ _tag: "Valid", content })
  })
}
