import {
  Amount,
  linkStepReferences,
  RecipeContent,
  type RecipeDetail,
  recipeDetails,
  type RecipeStep,
  rewrittenStep,
  Servings,
  stepParts,
  stepWords,
  type Ingredient,
  type Locale,
  type StepUse,
  type Unit,
  maxStepReasons,
  ShortText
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
  readonly why: string
  /** The step as stored: its timer is kept when the minutes field is left alone, what has no field always. */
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

export const emptyStep = (key: number): StepDraft => ({ key, text: "", minutes: "", why: "", original: Option.none() })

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
    // The words alone: references are put back on them when the draft is parsed.
    text: stepWords(step),
    minutes: Option.match(step.timerSeconds, { onNone: () => "", onSome: minutesText }),
    why: step.why ?? "",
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
  | { readonly _tag: "Why"; readonly position: number }
  | { readonly _tag: "TooManyWhys" }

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

/** Where a saved ingredient line now sits, and its amount before and after. */
interface Moved {
  readonly to: number
  readonly before: Ingredient["amount"]
  readonly after: Ingredient["amount"]
}

const sameAmount = (before: Ingredient["amount"], after: Ingredient["amount"]): boolean =>
  Option.match(before, {
    onNone: () => Option.isNone(after),
    onSome: (amount) => Option.exists(after, (next) => next.quantity === amount.quantity && next.unit === amount.unit)
  })

/**
 * How much goes in at a use after the edit: as saved while the line's amount is. A use the sentence
 * names, which was all of the line, takes the line's new amount, or the sentence would lose it. Any
 * other retyped amount is no longer known.
 */
const useAmount = (use: StepUse, { before, after }: Moved, named: boolean): Option.Option<Amount> => {
  if (use.amount === undefined) return Option.none()
  if (sameAmount(before, after)) return Option.some(use.amount)
  return named && sameAmount(before, Option.some(use.amount)) ? after : Option.none()
}

/**
 * The saved step's title, heat, doneness sign, hands-on mark and uses, with its sentence as typed. A use follows its
 * ingredient to the line's new place and goes with a removed line, and the sentence's references
 * follow their uses.
 */
const carried = (original: RecipeStep, text: string, moves: ReadonlyMap<number, Moved>) => {
  const { doneWhen, handsOn, heat, title } = original
  const places = new Map<number, number>()
  const named = new Set(stepParts(original).flatMap((part) => (part._tag === "Use" ? [part.use] : [])))
  const uses = original.uses?.flatMap((use, order) => {
    const moved = moves.get(use.ingredient)
    if (moved === undefined) return []
    places.set(order, places.size)
    const amount = useAmount(use, moved, named.has(order))
    return [{ ingredient: moved.to, ...(Option.isSome(amount) ? { amount: amount.value } : {}) }]
  })
  return {
    ...(title === undefined ? {} : { title }),
    ...(heat === undefined ? {} : { heat }),
    ...(doneWhen === undefined ? {} : { doneWhen }),
    ...(handsOn === undefined ? {} : { handsOn }),
    ...(uses === undefined ? {} : { uses }),
    text: rewrittenStep(original, text, (use) => Option.fromUndefinedOr(places.get(use)))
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
        before: line.original.value.amount,
        after: parsed.value.amount
      })
    }
    ingredients.push(parsed.value)
  }

  const steps: RecipeContent["steps"][number][] = []
  for (const [index, step] of draft.steps.entries()) {
    const position = index + 1
    const text = step.text.trim()
    const minutes = step.minutes.trim()
    const why = step.why.trim()
    if (text === "" && minutes === "" && why === "") continue
    if (text === "") return invalid({ _tag: "StepText", position })
    const timer = Option.flatMap(step.original, (original) => original.timerSeconds)
    const untouched = Option.exists(timer, (seconds) => minutesText(seconds) === minutes)
    let timerSeconds: Option.Option<number> = untouched ? timer : Option.none()
    if (!untouched && minutes !== "") {
      const value = numberOf(minutes)
      if (!Number.isInteger(value) || value <= 0) return invalid({ _tag: "Timer", position })
      timerSeconds = Option.some(value * 60)
    }
    if (why !== "" && Option.isNone(Schema.decodeUnknownOption(ShortText)(why))) {
      return invalid({ _tag: "Why", position })
    }
    steps.push({
      ...Option.match(step.original, {
        onNone: () => ({ text }),
        onSome: (original) => carried(original, text, moves)
      }),
      timerSeconds,
      ...(why === "" ? {} : { why })
    })
  }
  if (steps.filter((step) => step.why !== undefined).length > maxStepReasons) {
    return invalid({ _tag: "TooManyWhys" })
  }

  const typed = {
    ...draft.details,
    title,
    locale: draft.locale,
    servings: servings.value,
    ingredients,
    steps
  }
  // An amount typed right before an ingredient's words is not repeated by its reference.
  const changed = draft.steps.some((step) =>
    Option.exists(step.original, (original) => step.text.trim() !== stepWords(original).trim())
  )
  return Option.match(decodeContent(changed ? linkStepReferences(typed, "equal") : typed), {
    // The only limits not checked above are the lengths of a name and a step's text.
    onNone: () => invalid({ _tag: "Title" }),
    onSome: (content): ParsedDraft => ({ _tag: "Valid", content })
  })
}
