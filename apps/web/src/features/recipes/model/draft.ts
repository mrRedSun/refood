import {
  Amount,
  RecipeContent,
  type Heat,
  type RecipeStep,
  Servings,
  type Ingredient,
  type Locale,
  type StepUse,
  type Unit
} from "@refood/domain"
import { Option, Schema } from "effect"

/** The manual editor's fields as typed, with the ingredient each line started from. */
export interface IngredientDraft {
  readonly key: number
  readonly name: string
  readonly quantity: string
  readonly unit: Unit | ""
  readonly note: string
  readonly group: string
  /** Names separated by commas. */
  readonly substitutes: string
  readonly optional: boolean
  readonly original: Option.Option<Ingredient>
}

/** How much of one ingredient line goes into a step. The line is named by its key. */
export interface UseDraft {
  readonly line: number
  readonly quantity: string
  readonly unit: Unit | ""
}

export type HobLevel = Extract<Heat, { readonly _tag: "Hob" }>["level"]

export type HeatDraft =
  | { readonly _tag: "None" }
  | { readonly _tag: "Hob"; readonly level: HobLevel }
  | { readonly _tag: "Oven"; readonly celsius: string }

export interface StepDraft {
  readonly key: number
  readonly title: string
  readonly text: string
  readonly minutes: string
  readonly heat: HeatDraft
  readonly doneWhen: string
  readonly uses: readonly UseDraft[]
  /** The step as stored: its timer is kept when the minutes field is left alone. */
  readonly original: Option.Option<RecipeStep>
}

export interface RecipeDraft {
  readonly title: string
  readonly locale: Locale
  readonly servings: string
  readonly description: string
  readonly prepMinutes: string
  readonly cookMinutes: string
  readonly totalMinutes: string
  /** One per line. */
  readonly equipment: string
  /** One per line. */
  readonly tips: string
  readonly storage: string
  readonly ingredients: readonly IngredientDraft[]
  readonly steps: readonly StepDraft[]
}

export const emptyIngredient = (key: number): IngredientDraft => ({
  key,
  name: "",
  quantity: "",
  unit: "g",
  note: "",
  group: "",
  substitutes: "",
  optional: false,
  original: Option.none()
})

export const emptyStep = (key: number): StepDraft => ({
  key,
  title: "",
  text: "",
  minutes: "",
  heat: { _tag: "None" },
  doneWhen: "",
  uses: [],
  original: Option.none()
})

export const emptyDraft = (locale: Locale): RecipeDraft => ({
  title: "",
  locale,
  servings: "2",
  description: "",
  prepMinutes: "",
  cookMinutes: "",
  totalMinutes: "",
  equipment: "",
  tips: "",
  storage: "",
  ingredients: [emptyIngredient(0)],
  steps: [emptyStep(1)]
})

const minutesText = (seconds: number): string => String(Math.ceil(seconds / 60))

const numberText = (value: number | undefined): string => (value === undefined ? "" : String(value))

const heatDraft = (heat: Heat | undefined): HeatDraft => {
  if (heat === undefined) return { _tag: "None" }
  return heat._tag === "Hob" ? { _tag: "Hob", level: heat.level } : { _tag: "Oven", celsius: String(heat.celsius) }
}

const useDraft = (use: StepUse, content: RecipeContent): UseDraft => ({
  line: use.ingredient,
  quantity: numberText(use.amount?.quantity),
  unit:
    use.amount?.unit ??
    Option.match(content.ingredients[use.ingredient]?.amount ?? Option.none(), {
      onNone: () => "" as const,
      onSome: ({ unit }) => unit
    })
})

export const draftOf = (content: RecipeContent): RecipeDraft => ({
  title: content.title,
  locale: content.locale,
  servings: String(content.servings),
  description: content.description ?? "",
  prepMinutes: numberText(content.prepMinutes),
  cookMinutes: numberText(content.cookMinutes),
  totalMinutes: numberText(content.totalMinutes),
  equipment: (content.equipment ?? []).join("\n"),
  tips: (content.tips ?? []).join("\n"),
  storage: content.storage ?? "",
  // A saved line's key is its position in the revision, which its steps refer to.
  ingredients: content.ingredients.map((ingredient, index) => ({
    key: index,
    name: ingredient.name,
    quantity: Option.match(ingredient.amount, { onNone: () => "", onSome: (a) => String(a.quantity) }),
    unit: Option.match(ingredient.amount, { onNone: () => "", onSome: (a) => a.unit }),
    note: ingredient.note ?? "",
    group: ingredient.group ?? "",
    substitutes: (ingredient.substitutes ?? []).join(", "),
    optional: ingredient.optional === true,
    original: Option.some(ingredient)
  })),
  steps: content.steps.map((step, index) => ({
    key: content.ingredients.length + index,
    title: step.title ?? "",
    text: step.text,
    minutes: Option.match(step.timerSeconds, { onNone: () => "", onSome: minutesText }),
    heat: heatDraft(step.heat),
    doneWhen: step.doneWhen ?? "",
    uses: (step.uses ?? []).map((use) => useDraft(use, content)),
    original: Option.some(step)
  }))
})

/**
 * Changes one ingredient line. A retyped amount makes what the steps take of it stale, so those
 * amounts are cleared for the Member to fill in again.
 */
export const changeLine = (draft: RecipeDraft, key: number, change: Partial<IngredientDraft>): RecipeDraft => {
  const before = draft.ingredients.find((line) => line.key === key)
  if (before === undefined) return draft
  const after = { ...before, ...change }
  const retyped = after.quantity !== before.quantity || after.unit !== before.unit
  return {
    ...draft,
    ingredients: draft.ingredients.map((line) => (line.key === key ? after : line)),
    steps: retyped
      ? draft.steps.map((step) => ({
          ...step,
          uses: step.uses.map((use) => (use.line === key ? { line: key, quantity: "", unit: after.unit } : use))
        }))
      : draft.steps
  }
}

export type DraftProblem =
  | { readonly _tag: "Title" }
  | { readonly _tag: "Servings" }
  | { readonly _tag: "IngredientName"; readonly position: number }
  | { readonly _tag: "Amount"; readonly position: number }
  | { readonly _tag: "StepText"; readonly position: number }
  | { readonly _tag: "Timer"; readonly position: number }
  | { readonly _tag: "Minutes" }
  | { readonly _tag: "Oven"; readonly position: number }
  | { readonly _tag: "UseAmount"; readonly position: number }
  | { readonly _tag: "TooLong" }

export type ParsedDraft =
  | { readonly _tag: "Valid"; readonly content: RecipeContent }
  | { readonly _tag: "Invalid"; readonly problem: DraftProblem }

const decodeAmount = Schema.decodeUnknownOption(Amount)
const decodeContent = Schema.decodeUnknownOption(Schema.toType(RecipeContent))

const numberOf = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", ".")))

/** A key holding the text, or no key for a blank field. */
const said = <K extends string>(key: K, value: string): Partial<Record<K, string>> => {
  const result: Partial<Record<K, string>> = {}
  if (value.trim() !== "") result[key] = value.trim()
  return result
}

const listOf = (text: string, separator: string): readonly string[] =>
  text
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item !== "")

/** The substitutes as typed. An untouched field keeps the stored names, commas and all. */
const substitutesOf = (line: IngredientDraft) => {
  const stored = Option.getOrUndefined(line.original)?.substitutes
  if (stored?.join(", ") === line.substitutes) return { substitutes: stored }
  const typed = listOf(line.substitutes, ",")
  return typed.length === 0 ? {} : { substitutes: typed }
}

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
  const storedOptional = Option.getOrUndefined(draft.original)?.optional
  const asides = {
    ...said("group", draft.group),
    ...said("note", draft.note),
    ...(draft.optional || storedOptional !== undefined ? { optional: draft.optional } : {}),
    ...substitutesOf(draft)
  }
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

/**
 * What a step takes, pointing at its ingredients' places among the lines kept. A use of a removed
 * line goes with it.
 */
const usesOf = (step: StepDraft, places: ReadonlyMap<number, number>): readonly StepUse[] | "badAmount" => {
  const uses: StepUse[] = []
  for (const use of step.uses) {
    const ingredient = places.get(use.line)
    if (ingredient === undefined) continue
    if (use.quantity.trim() === "") {
      uses.push({ ingredient })
      continue
    }
    const amount = decodeAmount({ quantity: numberOf(use.quantity), unit: use.unit })
    if (Option.isNone(amount)) return "badAmount"
    uses.push({ ingredient, amount: amount.value })
  }
  return uses
}

const heatOf = (heat: HeatDraft): { readonly heat?: Heat } | "badOven" => {
  switch (heat._tag) {
    case "None":
      return {}
    case "Hob":
      return { heat: { _tag: "Hob", level: heat.level } }
    case "Oven": {
      const celsius = numberOf(heat.celsius)
      return Number.isInteger(celsius) && celsius >= 30 && celsius <= 300
        ? { heat: { _tag: "Oven", celsius } }
        : "badOven"
    }
  }
}

const timerOf = (step: StepDraft): Option.Option<number> | "badTimer" => {
  const minutes = step.minutes.trim()
  const stored = Option.flatMap(step.original, (original) => original.timerSeconds)
  // A timer the field shows rounded keeps its seconds while the field is left alone.
  if (Option.exists(stored, (seconds) => minutesText(seconds) === minutes)) return stored
  if (minutes === "") return Option.none()
  const value = numberOf(minutes)
  return Number.isInteger(value) && value > 0 ? Option.some(value * 60) : "badTimer"
}

const isBlank = (step: StepDraft): boolean =>
  [step.title, step.text, step.minutes, step.doneWhen].every((field) => field.trim() === "") &&
  step.heat._tag === "None" &&
  step.uses.length === 0

const invalid = (problem: DraftProblem): ParsedDraft => ({ _tag: "Invalid", problem })

/** The whole minutes typed in the three time fields, or none when one of them is not minutes. */
const timesOf = (draft: RecipeDraft) => {
  const times: { prepMinutes?: number; cookMinutes?: number; totalMinutes?: number } = {}
  for (const key of ["prepMinutes", "cookMinutes", "totalMinutes"] as const) {
    if (draft[key].trim() === "") continue
    const value = numberOf(draft[key])
    if (!Number.isInteger(value) || value < 0 || value > 10_000) return Option.none()
    times[key] = value
  }
  return Option.some(times)
}

/** Turns the typed fields into content, or names the first field to fix. Blank lines are dropped. */
export const parseDraft = (draft: RecipeDraft): ParsedDraft => {
  const title = draft.title.trim()
  if (title === "" || title.length > 200) return invalid({ _tag: "Title" })
  const servings = Schema.decodeUnknownOption(Servings)(numberOf(draft.servings))
  if (Option.isNone(servings)) return invalid({ _tag: "Servings" })
  const times = timesOf(draft)
  if (Option.isNone(times)) return invalid({ _tag: "Minutes" })

  const ingredients: Ingredient[] = []
  /** Where each kept line now sits, by its key. */
  const places = new Map<number, number>()
  for (const [index, line] of draft.ingredients.entries()) {
    const position = index + 1
    if ([line.name, line.quantity, line.note, line.group, line.substitutes].every((field) => field.trim() === "")) {
      continue
    }
    const parsed = parseIngredient(line)
    if (parsed === "badAmount") return invalid({ _tag: "Amount", position })
    if (Option.isNone(parsed)) return invalid({ _tag: "IngredientName", position })
    places.set(line.key, ingredients.length)
    ingredients.push(parsed.value)
  }

  const steps: RecipeContent["steps"][number][] = []
  for (const [index, step] of draft.steps.entries()) {
    const position = index + 1
    if (isBlank(step)) continue
    const text = step.text.trim()
    if (text === "") return invalid({ _tag: "StepText", position })
    const timerSeconds = timerOf(step)
    if (timerSeconds === "badTimer") return invalid({ _tag: "Timer", position })
    const heat = heatOf(step.heat)
    if (heat === "badOven") return invalid({ _tag: "Oven", position })
    const uses = usesOf(step, places)
    if (uses === "badAmount") return invalid({ _tag: "UseAmount", position })
    const listedUses = Option.exists(step.original, (original) => original.uses !== undefined)
    steps.push({
      ...said("title", step.title),
      ...heat,
      ...said("doneWhen", step.doneWhen),
      ...(uses.length > 0 || listedUses ? { uses } : {}),
      text,
      timerSeconds
    })
  }

  const equipment = listOf(draft.equipment, "\n")
  const tips = listOf(draft.tips, "\n")
  const content = {
    ...said("description", draft.description),
    ...times.value,
    ...(equipment.length === 0 ? {} : { equipment }),
    ...(tips.length === 0 ? {} : { tips }),
    ...said("storage", draft.storage),
    title,
    locale: draft.locale,
    servings: servings.value,
    ingredients,
    steps
  }
  return Option.match(decodeContent(content), {
    // What is left unchecked above is how long each text and list may be.
    onNone: () => invalid({ _tag: "TooLong" }),
    onSome: (content): ParsedDraft => ({ _tag: "Valid", content })
  })
}
