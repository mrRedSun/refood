import {
  AgentCheckpointId,
  type ChatCardId,
  type ChatViewer,
  RecipeId,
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
  card: ToolCard,
  saved_recipe_id: Schema.NullOr(RecipeId),
  saved_checkpoint_id: Schema.NullOr(AgentCheckpointId)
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
                AND t.household_id = ${viewer.householdId}
                AND t.deleted_at IS NULL
                AND (t.member_id = ${viewer.memberId} OR t.shared_with_household)
              FOR UPDATE OF c
            `
            const found = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new SuggestionNotFound())
            const row = yield* Effect.orDie(Schema.decodeUnknownEffect(Row)(found))
            if (row.card._tag !== "Suggestion") {
              return yield* new SuggestionNotFound()
            }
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
