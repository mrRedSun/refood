import {
  AgentCheckpointId,
  type ChatCardId,
  type ChatViewer,
  HouseholdId,
  MemberId,
  RecipeId,
  type RecipeImage,
  type RecipeRevisionId,
  SuggestionNotFound,
  ToolCard
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { makeCheckpointRepository } from "./Checkpoints.ts"
import { makeRecipeRepository, type StoredRecipe } from "./Recipes.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

/** A saved suggestion: the Recipe, and the AgentCheckpoint whose Undo takes the save back. */
export interface SavedCard {
  readonly recipe: StoredRecipe
  readonly checkpointId: Option.Option<AgentCheckpointId>
}

/**
 * Saving a Recipe the chef suggested, exactly as its card showed it. The model is not asked again.
 */
export class SuggestionStore extends Context.Service<
  SuggestionStore,
  {
    /**
     * Saves the card's Recipe, under an AgentCheckpoint of its own. Once saved, it answers with that
     * Recipe however often it is called; after the save is undone or the Recipe deleted, it saves a
     * new one. A card the viewer cannot see, or that is no suggestion, is `SuggestionNotFound`.
     */
    readonly save: (viewer: ChatViewer, cardId: ChatCardId) => Effect.Effect<SavedCard, SuggestionNotFound>
  }
>()("@refood/db/SuggestionStore") {}

const Row = Schema.Struct({
  card: ToolCard.cases.Suggestion,
  saved_recipe_id: Schema.NullOr(RecipeId),
  saved_checkpoint_id: Schema.NullOr(AgentCheckpointId)
})

/** The AgentCheckpoint a Recipe was saved in, closed by now. */
const Save = Schema.Struct({
  checkpoint_id: AgentCheckpointId,
  author_id: MemberId,
  household_id: HouseholdId,
  closed_at: Schema.String
})

const SavedFromCard = Schema.Struct({ ...Save.fields, saved_recipe_id: RecipeId })

/**
 * Gives a saved Recipe its photo as a new revision recorded in the AgentCheckpoint that saved it, so
 * one Undo still takes back the whole save. `save` is that checkpoint's row, locked by the caller's
 * transaction. Answers the new revision, or none when the Recipe changed, is gone or has a photo:
 * `revisionId` names the only one that gets it, or else the first revision does.
 */
export const attachInCheckpoint = Effect.fnUntraced(function* (
  row: unknown,
  recipeId: RecipeId,
  revisionId: RecipeRevisionId | undefined,
  photo: RecipeImage
) {
  const sql = yield* SqlClient.SqlClient
  const save = yield* Effect.orDie(Schema.decodeUnknownEffect(Save)(row))
  const scope = { memberId: save.author_id, householdId: save.household_id }
  const recipes = yield* makeRecipeRepository.pipe(Effect.provideService(HouseholdScope, scope))
  const saved = yield* recipes.get(recipeId).pipe(Effect.option)
  if (
    Option.isNone(saved) ||
    (revisionId === undefined ? saved.value.revisionNumber !== 1 : saved.value.revisionId !== revisionId) ||
    Option.isSome(saved.value.image)
  ) {
    return Option.none<RecipeRevisionId>()
  }

  // Only an open checkpoint takes entries. No other transaction sees it open.
  yield* sql`UPDATE agent_checkpoints SET state = 'Open', closed_at = NULL WHERE id = ${save.checkpoint_id}`
  const revised = yield* recipes
    .revise(saved.value.id, saved.value.revisionId, saved.value.content, Option.some(photo))
    .pipe(
      Effect.provideService(ChangeContext, { checkpoint: Option.some(save.checkpoint_id) }),
      Effect.map((recipe) => Option.some(recipe.revisionId)),
      // The read above takes no lock, so a Member may have edited or deleted the Recipe since. Their
      // change stands, and the Recipe goes without the photo.
      Effect.catchTags({
        RevisionConflict: () => Effect.succeed(Option.none<RecipeRevisionId>()),
        NotFound: () => Effect.succeed(Option.none<RecipeRevisionId>())
      })
    )
  yield* sql`
    UPDATE agent_checkpoints SET state = 'Closed', closed_at = ${save.closed_at}::timestamptz
    WHERE id = ${save.checkpoint_id}
  `
  return revised
})

/**
 * Gives the Recipe saved from a card the photo that reached the card after the save. Nothing happens
 * once the save was undone, or the Recipe changed or has a photo. It runs inside the caller's
 * transaction, which holds the card's row.
 */
export const attachSavedPhoto = Effect.fnUntraced(function* (cardId: ChatCardId, photo: RecipeImage) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT c.saved_recipe_id, k.id AS checkpoint_id, k.author_id, k.household_id, k.closed_at::text AS closed_at
    FROM chat_cards c JOIN agent_checkpoints k ON k.id = c.saved_checkpoint_id
    WHERE c.id = ${cardId} AND c.saved_recipe_id IS NOT NULL AND k.state = 'Closed'
    FOR UPDATE OF k
  `
  if (rows[0] === undefined) return
  const { saved_recipe_id } = yield* Effect.orDie(Schema.decodeUnknownEffect(SavedFromCard)(rows[0]))
  yield* attachInCheckpoint(rows[0], saved_recipe_id, undefined, photo)
})

export const SuggestionStoreLive = Layer.effect(
  SuggestionStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const save = Effect.fn("SuggestionStore.save")(function* (viewer: ChatViewer, cardId: ChatCardId) {
      const scope = { memberId: viewer.memberId, householdId: viewer.householdId }
      const scoped = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | HouseholdScope>) =>
        effect.pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(HouseholdScope, scope))
      const recipes = yield* scoped(makeRecipeRepository)
      const checkpoints = yield* scoped(makeCheckpointRepository)

      // The row lock makes two taps at once save one Recipe.
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              SELECT c.card, c.saved_recipe_id, c.saved_checkpoint_id
              FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
              WHERE c.id = ${cardId}
                AND c.card->>'_tag' = 'Suggestion'
                AND t.household_id = ${viewer.householdId}
                AND t.deleted_at IS NULL
                AND (t.member_id = ${viewer.memberId} OR t.shared_with_household)
              FOR UPDATE OF c
            `
            const found = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new SuggestionNotFound())
            const row = yield* Effect.orDie(Schema.decodeUnknownEffect(Row)(found))
            if (row.saved_recipe_id !== null) {
              const saved = yield* recipes.get(row.saved_recipe_id).pipe(Effect.option)
              if (Option.isSome(saved)) {
                return { recipe: saved.value, checkpointId: Option.fromNullOr(row.saved_checkpoint_id) }
              }
            }
            const checkpoint = yield* checkpoints.open
            const recipe = yield* recipes
              .create(row.card.content, row.card.photo)
              .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(checkpoint) }))
            yield* Effect.orDie(checkpoints.close(checkpoint, Option.none()))
            yield* sql`
              UPDATE chat_cards SET saved_recipe_id = ${recipe.id}, saved_checkpoint_id = ${checkpoint}
              WHERE id = ${cardId}
            `
            return { recipe, checkpointId: Option.some(checkpoint) }
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    })

    return SuggestionStore.of({ save })
  })
)
