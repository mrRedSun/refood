import { Option, Schema } from "effect"
import { LongText, type RecipeContent, type RecipeStep, ShortText } from "./Recipe.ts"
import { keptReferences } from "./StepText.ts"

// Reading a RecipeRevision in the other language (docs/ARCHITECTURE.md, "Two languages"). Only the
// text a cook reads is translated. Amounts, units, grams, nutrition, confidence, timers, heat, the
// source's words and ids never reach the translator, so a translation cannot change them.

/** A part of a Recipe that is translated, and cached, on its own. */
export const TranslatableField = Schema.Literals(["title", "details", "ingredients", "steps"])
export type TranslatableField = typeof TranslatableField.Type

/** Every translatable field, in the order a reader sees them. */
export const translatableFields: readonly TranslatableField[] = ["title", "details", "ingredients", "steps"]

const Title = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200))
const StepText = Schema.NonEmptyString.check(Schema.isMaxLength(4000))

const Details = Schema.Struct({
  description: Schema.optionalKey(LongText),
  equipment: Schema.optionalKey(Schema.Array(ShortText)),
  tips: Schema.optionalKey(Schema.Array(LongText)),
  storage: Schema.optionalKey(LongText)
})

const IngredientText = Schema.Struct({
  name: Title,
  note: Schema.optionalKey(ShortText),
  group: Schema.optionalKey(ShortText),
  substitutes: Schema.optionalKey(Schema.Array(ShortText))
})

const StepWords = Schema.Struct({
  text: StepText,
  title: Schema.optionalKey(ShortText),
  doneWhen: Schema.optionalKey(LongText),
  why: Schema.optionalKey(ShortText)
})

/** The text of one field, as the translator receives and returns it. */
export const FieldText = {
  title: Title,
  details: Details,
  ingredients: Schema.Array(IngredientText),
  steps: Schema.Array(StepWords)
} as const

/**
 * The translatable text of a Recipe, or of the fields a reader asked for. Each field is present
 * only when it is to be translated, and holds text only, ingredients and steps in their order.
 */
export const RecipeText = Schema.Struct({
  title: Schema.optionalKey(FieldText.title),
  details: Schema.optionalKey(FieldText.details),
  ingredients: Schema.optionalKey(FieldText.ingredients),
  steps: Schema.optionalKey(FieldText.steps)
})
export type RecipeText = typeof RecipeText.Type

/** The keys of `source` that hold a value, so an absent text stays absent. */
const present = <A extends object, K extends keyof A>(source: A, keys: readonly K[]): Partial<Pick<A, K>> => {
  const found: Partial<Pick<A, K>> = {}
  for (const key of keys) {
    if (source[key] !== undefined) {
      found[key] = source[key]
    }
  }
  return found
}

const detailKeys = ["description", "equipment", "tips", "storage"] as const
const ingredientKeys = ["note", "group", "substitutes"] as const
const stepKeys = ["title", "doneWhen", "why"] as const

/** Whether the Recipe has any text of its own in `field`. An empty one needs no translator. */
export const hasText = (content: RecipeContent, field: TranslatableField): boolean =>
  field !== "details" || detailKeys.some((key) => content[key] !== undefined)

/** The text of `fields` in a Recipe's content, ready to hand to a translator. */
export const recipeText = (content: RecipeContent, fields: readonly TranslatableField[]): RecipeText => {
  const wanted = new Set(fields)
  return {
    ...(wanted.has("title") ? { title: content.title } : {}),
    ...(wanted.has("details") ? { details: present(content, detailKeys) } : {}),
    ...(wanted.has("ingredients")
      ? {
          ingredients: content.ingredients.map((ingredient) => ({
            name: ingredient.name,
            ...present(ingredient, ingredientKeys)
          }))
        }
      : {}),
    ...(wanted.has("steps")
      ? { steps: content.steps.map((step) => ({ text: step.text, ...present(step, stepKeys) })) }
      : {})
  }
}

/** The fields that a `RecipeText` holds. */
export const textFields = (text: RecipeText): TranslatableField[] =>
  translatableFields.filter((field) => text[field] !== undefined)

/** Which keys and how many list entries a value holds: what a translation must not change. */
const shapeOf = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(shapeOf).join()}]`
  }
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => `${key}:${shapeOf(entry)}`)
      .toSorted()
      .join()}}`
  }
  return "text"
}

/**
 * Whether `translated` has exactly the fields of `source`, with one entry for every entry and the
 * same texts in each. A translator's answer that drops, adds or merges a line is refused rather
 * than shown, because the entries are matched to amounts and timers by position.
 */
export const matchesShape = (source: RecipeText, translated: RecipeText): boolean =>
  shapeOf(source) === shapeOf(translated)

/**
 * The content with the text of `translated` put in place. Structured values stay as they were, and
 * so does `locale`, which names the canonical language. None when the text does not fit the
 * content, for example a cached entry with another number of steps.
 */
export const applyRecipeText = (content: RecipeContent, translated: RecipeText): Option.Option<RecipeContent> => {
  const { details, ingredients, steps, title } = translated
  if (
    (ingredients !== undefined && ingredients.length !== content.ingredients.length) ||
    (steps !== undefined && steps.length !== content.steps.length)
  ) {
    return Option.none()
  }
  return Option.some({
    ...content,
    ...details,
    title: title ?? content.title,
    ingredients: content.ingredients.map((ingredient, index) => ({ ...ingredient, ...ingredients?.[index] })),
    steps: content.steps.map((step, index) => translatedStep(step, steps?.[index]))
  })
}

/** One step with its translated words, naming no ingredient its source did not name. */
const translatedStep = (step: RecipeStep, words: typeof StepWords.Type | undefined): RecipeStep => {
  if (words === undefined) {
    return step
  }
  const text = keptReferences(words.text, step)
  // A sentence of nothing but dropped marks has no words to show.
  return { ...step, ...words, text: text === "" ? step.text : text }
}

/** Whether a field of a translated Recipe is the canonical text or a translation of it. */
export const TextOrigin = Schema.Literals(["canonical", "translated"])
export type TextOrigin = typeof TextOrigin.Type
