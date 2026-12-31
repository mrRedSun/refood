import {
  clipText,
  ImportAsk,
  ImportFailure,
  ImportStage,
  Ingredient,
  Locale,
  Minutes,
  RecipeContent,
  RecipeStep,
  Servings
} from "@refood/domain"
import { Option, Schema, Struct } from "effect"

/** A catalogue recipe that filled a gap in a draft, and what it filled. */
export const GroundingSource = Schema.Struct({
  catalogueId: Schema.Int,
  title: Schema.NonEmptyString,
  contributed: Schema.Array(Schema.Literals(["ingredients", "steps"]))
})
export type GroundingSource = typeof GroundingSource.Type

const { description, prepMinutes, cookMinutes, totalMinutes, equipment, tips, storage } = RecipeContent.fields

/** What a source may say about a Recipe beyond its ingredients and method. Absent means it did not. */
export const recipeDetailFields = { description, prepMinutes, cookMinutes, totalMinutes, equipment, tips, storage }
export type RecipeDetails = Pick<RecipeContent, keyof typeof recipeDetailFields>

/** The details as a source gave them, before any is checked: possibly empty, too long or nonsense. */
export interface StatedDetails {
  readonly description?: string | null | undefined
  readonly prepMinutes?: number | null | undefined
  readonly cookMinutes?: number | null | undefined
  readonly totalMinutes?: number | null | undefined
  readonly equipment?: readonly string[] | null | undefined
  readonly tips?: readonly string[] | null | undefined
  readonly storage?: string | null | undefined
}

/** A text clipped to `graphemes`, or nothing when it is blank. */
export const statedText = (text: string | null | undefined, graphemes: number): string | undefined => {
  const clipped = clipText((text ?? "").trim(), graphemes).trim()
  return clipped === "" ? undefined : clipped
}

const asMinutes = Schema.decodeUnknownOption(Minutes)
const statedMinutes = (minutes: number | null | undefined): number | undefined =>
  minutes === null || minutes === undefined ? undefined : Option.getOrUndefined(asMinutes(Math.round(minutes)))

const statedLines = (lines: readonly string[] | null | undefined, most: number, graphemes: number) => {
  const kept = (lines ?? []).flatMap((line) => statedText(line, graphemes) ?? []).slice(0, most)
  return kept.length === 0 ? undefined : kept
}

/** The details that hold something within the domain's bounds. The rest are left out, never filled in. */
export const detailsOf = (stated: StatedDetails): RecipeDetails => {
  const description = statedText(stated.description, 1000)
  const prepMinutes = statedMinutes(stated.prepMinutes)
  const cookMinutes = statedMinutes(stated.cookMinutes)
  const totalMinutes = statedMinutes(stated.totalMinutes)
  const equipment = statedLines(stated.equipment, 30, 200)
  const tips = statedLines(stated.tips, 20, 1000)
  const storage = statedText(stated.storage, 1000)
  return {
    ...(description === undefined ? {} : { description }),
    ...(prepMinutes === undefined ? {} : { prepMinutes }),
    ...(cookMinutes === undefined ? {} : { cookMinutes }),
    ...(totalMinutes === undefined ? {} : { totalMinutes }),
    ...(equipment === undefined ? {} : { equipment }),
    ...(tips === undefined ? {} : { tips }),
    ...(storage === undefined ? {} : { storage })
  }
}

/**
 * A Recipe as an import read it, before a Member saves it. It is `RecipeContent` except that the
 * servings may be unknown, plus where it came from: the page's URL and any catalogue recipe that
 * filled a gap.
 */
export const ImportDraft = Schema.Struct({
  title: RecipeContent.fields.title,
  locale: Locale,
  servings: Schema.OptionFromNullOr(Servings),
  ingredients: Schema.Array(Ingredient),
  steps: Schema.Array(RecipeStep),
  sourceUrl: Schema.OptionFromNullOr(Schema.String),
  grounding: Schema.Array(GroundingSource),
  ...recipeDetailFields
})
export type ImportDraft = typeof ImportDraft.Type

/**
 * One element of `ImportJob.run`'s stream. `Progress` carries a stage still under way; the last
 * element is always `Completed`, `NeedsInput` or `Failed`, named as the domain's terminal stages,
 * and the first two carry the draft.
 */
export const ImportUpdate = Schema.TaggedUnion({
  Progress: { stage: ImportStage },
  Completed: { draft: ImportDraft },
  NeedsInput: { ask: ImportAsk, draft: ImportDraft },
  Failed: { reason: ImportFailure, maxVideoSeconds: Schema.optionalKey(Schema.Int) }
})
export type ImportUpdate = typeof ImportUpdate.Type

/** The domain stage an update stands for, which is what the ImportJob saves. */
export const stageOf = (update: ImportUpdate): ImportStage => {
  switch (update._tag) {
    case "Progress":
      return update.stage
    case "Completed":
      return ImportStage.cases.Completed.make({})
    case "NeedsInput":
      return ImportStage.cases.NeedsInput.make({ ask: update.ask })
    case "Failed":
      return ImportStage.cases.Failed.make(Struct.omit(update, ["_tag"]))
  }
}

/** The content a Member can save, once the draft has its servings. */
export const toRecipeContent = (draft: ImportDraft): Option.Option<RecipeContent> => {
  const content = Struct.omit(draft, ["servings", "sourceUrl", "grounding"])
  return Option.map(draft.servings, (stated) => ({ ...content, servings: stated }))
}
