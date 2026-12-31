import {
  ImportAsk,
  ImportFailure,
  ImportStage,
  Ingredient,
  Locale,
  RecipeContent,
  RecipeStep,
  Servings
} from "@refood/domain"
import { Option, Schema } from "effect"

/** A catalogue recipe that filled a gap in a draft, and what it filled. */
export const GroundingSource = Schema.Struct({
  catalogueId: Schema.Int,
  title: Schema.NonEmptyString,
  contributed: Schema.Array(Schema.Literals(["ingredients", "steps"]))
})
export type GroundingSource = typeof GroundingSource.Type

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
  grounding: Schema.Array(GroundingSource)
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
  Failed: { reason: ImportFailure }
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
      return ImportStage.cases.Failed.make({ reason: update.reason })
  }
}

/** The content a Member can save, once the draft has its servings. */
export const toRecipeContent = (draft: ImportDraft): Option.Option<RecipeContent> =>
  Option.map(draft.servings, (servings) => ({
    title: draft.title,
    locale: draft.locale,
    servings,
    ingredients: draft.ingredients,
    steps: draft.steps
  }))
