import { Option, Schema } from "effect"
import type { RecipeContent } from "./Recipe.ts"

// Reading a RecipeRevision in the other language (docs/ARCHITECTURE.md, "Two languages"). Only the
// text a cook reads is translated: the title, each ingredient's name and each step's text. Amounts,
// units, grams, nutrition, confidence, timers and ids never reach the translator, so a translation
// cannot change them.

/** A part of a Recipe that is translated, and cached, on its own. */
export const TranslatableField = Schema.Literals(["title", "ingredients", "steps"])
export type TranslatableField = typeof TranslatableField.Type

/** Every translatable field, in the order a reader sees them. */
export const translatableFields: readonly TranslatableField[] = ["title", "ingredients", "steps"]

const Title = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200))
const IngredientName = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200))
const StepText = Schema.NonEmptyString.check(Schema.isMaxLength(4000))

/** The text of one field, as the translator receives and returns it. */
export const FieldText = {
  title: Title,
  ingredients: Schema.Array(IngredientName),
  steps: Schema.Array(StepText)
} as const

/**
 * The translatable text of a Recipe, or of the fields a reader asked for. Each field is present
 * only when it is to be translated, and holds text only: ingredient names in their order, step
 * texts in theirs.
 */
export const RecipeText = Schema.Struct({
  title: Schema.optionalKey(FieldText.title),
  ingredients: Schema.optionalKey(FieldText.ingredients),
  steps: Schema.optionalKey(FieldText.steps)
})
export type RecipeText = typeof RecipeText.Type

/** The text of `fields` in a Recipe's content, ready to hand to a translator. */
export const recipeText = (content: RecipeContent, fields: readonly TranslatableField[]): RecipeText => {
  const wanted = new Set(fields)
  return {
    ...(wanted.has("title") ? { title: content.title } : {}),
    ...(wanted.has("ingredients") ? { ingredients: content.ingredients.map((ingredient) => ingredient.name) } : {}),
    ...(wanted.has("steps") ? { steps: content.steps.map((step) => step.text) } : {})
  }
}

/** The fields that a `RecipeText` holds. */
export const textFields = (text: RecipeText): TranslatableField[] =>
  translatableFields.filter((field) => text[field] !== undefined)

/**
 * Whether `translated` has exactly the fields of `source`, with one entry for every ingredient and
 * step. A translator's answer that drops, adds or merges a line is refused rather than shown,
 * because the entries are matched to amounts and timers by position.
 */
export const matchesShape = (source: RecipeText, translated: RecipeText): boolean =>
  (source.title === undefined) === (translated.title === undefined) &&
  source.ingredients?.length === translated.ingredients?.length &&
  source.steps?.length === translated.steps?.length

/**
 * The content with the text of `translated` put in place. Structured values stay as they were, and
 * so does `locale`, which names the canonical language. None when the text does not fit the
 * content, for example a cached entry with another number of steps.
 */
export const applyRecipeText = (content: RecipeContent, translated: RecipeText): Option.Option<RecipeContent> => {
  const ingredients = translated.ingredients
  const steps = translated.steps
  if (
    (ingredients !== undefined && ingredients.length !== content.ingredients.length) ||
    (steps !== undefined && steps.length !== content.steps.length)
  ) {
    return Option.none()
  }
  return Option.some({
    ...content,
    title: translated.title ?? content.title,
    ingredients: content.ingredients.map((ingredient, index) => ({
      ...ingredient,
      name: ingredients?.[index] ?? ingredient.name
    })),
    steps: content.steps.map((step, index) => ({ ...step, text: steps?.[index] ?? step.text }))
  })
}

/** Whether a field of a translated Recipe is the canonical text or a translation of it. */
export const TextOrigin = Schema.Literals(["canonical", "translated"])
export type TextOrigin = typeof TextOrigin.Type
