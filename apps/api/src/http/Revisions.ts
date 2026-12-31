import type { RecipeRepository } from "@refood/db"
import { type RecipeId, type RecipeRevisionId, RevisionNotFound, RevisionPurged } from "@refood/domain"
import { Effect, Option } from "effect"

/** One revision of a Recipe with its content and photo, or why it cannot be read. */
export const revisionState = (recipes: RecipeRepository["Service"], id: RecipeId, revisionId: RecipeRevisionId) =>
  Effect.gen(function* () {
    const history = yield* recipes.history(id)
    const entry = yield* Effect.fromOption(
      Option.fromNullishOr(history.find((revision) => revision.id === revisionId)),
      () => new RevisionNotFound()
    )
    const content = yield* Effect.fromOption(entry.content, () => new RevisionPurged())
    return { content, image: entry.image }
  })
