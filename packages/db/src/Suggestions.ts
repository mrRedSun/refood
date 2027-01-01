import {
  AgentCheckpointId,
  type ChatCardId,
  type ChatThreadId,
  type ChatViewer,
  HouseholdId,
  MemberId,
  mixedOrigin,
  RecipeId,
  RecipeImage,
  type RecipeOrigin,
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

/** What bounds a save that a chef's turn makes. */
export interface SaveWithin {
  /** The only thread whose cards may be saved. */
  readonly thread: Option.Option<ChatThreadId>
  /** The open AgentCheckpoint the save joins. Without one it gets a checkpoint of its own. */
  readonly checkpoint: Option.Option<AgentCheckpointId>
  /** Who is saving: the chef in a marked turn makes the Recipe outside, whatever the card says. */
  readonly origin: RecipeOrigin
}

const anywhere: SaveWithin = { thread: Option.none(), checkpoint: Option.none(), origin: "member" }

/**
 * Saving a Recipe the chef suggested, exactly as its card showed it. The model is not asked again.
 */
export class SuggestionStore extends Context.Service<
  SuggestionStore,
  {
    /**
     * Saves the card's Recipe, for the card's button and the chef's tool alike. Once saved, it
     * answers with that Recipe however often it is called; after the save is undone or the Recipe
     * deleted, it saves a new one. A card the viewer cannot see, one outside `thread` when that is
     * given, or one that is no suggestion, is `SuggestionNotFound`.
     */
    readonly save: (
      viewer: ChatViewer,
      cardId: ChatCardId,
      within?: SaveWithin
    ) => Effect.Effect<SavedCard, SuggestionNotFound>
    /**
     * Gives the Recipes saved in an AgentCheckpoint the photos their cards got while it was open.
     * Called once it is closed.
     */
    readonly attachPhotos: (viewer: ChatViewer, checkpointId: AgentCheckpointId) => Effect.Effect<void>
  }
>()("@refood/db/SuggestionStore") {}

const Row = Schema.Struct({
  card: ToolCard.cases.Suggestion,
  saved_recipe_id: Schema.NullOr(RecipeId),
  saved_checkpoint_id: Schema.NullOr(AgentCheckpointId),
  /** Whether the reply that showed the card held outside text; none while it is being written. */
  holds_imported: Schema.NullOr(Schema.Boolean)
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
 * Gives a Recipe a photo found for it as a Member's own change, recorded in no AgentCheckpoint, as a
 * photo the Member chose would be. Answers the new revision, or none when the Recipe is gone, is no
 * longer at `onto` or has a photo: a Member's change meanwhile stands.
 */
export const attachAsMember = Effect.fnUntraced(function* (
  viewer: HouseholdScope["Service"],
  recipeId: RecipeId,
  onto: RecipeRevisionId,
  photo: RecipeImage
) {
  const recipes = yield* makeRecipeRepository.pipe(Effect.provideService(HouseholdScope, viewer))
  const current = yield* recipes.get(recipeId).pipe(Effect.option)
  if (Option.isNone(current) || current.value.revisionId !== onto || Option.isSome(current.value.image)) {
    return Option.none<RecipeRevisionId>()
  }
  return yield* recipes.revise(current.value.id, onto, current.value.content, Option.some(photo)).pipe(
    // Only the photo changes, and the Recipe keeps its origin.
    Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }),
    Effect.map((recipe) => Option.some(recipe.revisionId)),
    Effect.catchTags({
      RevisionConflict: () => Effect.succeed(Option.none<RecipeRevisionId>()),
      NotFound: () => Effect.succeed(Option.none<RecipeRevisionId>())
    })
  )
})

/**
 * Gives a saved Recipe its photo as a new revision recorded in the AgentCheckpoint that saved it, so
 * one Undo still takes back the whole save. `save` is that checkpoint's row, locked by the caller's
 * transaction. Answers the new revision, or none when the Recipe changed, is gone or has a photo:
 * `onto` names the only revision that gets it, the first one, or whichever is current.
 */
export const attachInCheckpoint = Effect.fnUntraced(function* (
  row: unknown,
  recipeId: RecipeId,
  onto: RecipeRevisionId | "first" | "current",
  photo: RecipeImage
) {
  const sql = yield* SqlClient.SqlClient
  const save = yield* Effect.orDie(Schema.decodeUnknownEffect(Save)(row))
  const scope = { memberId: save.author_id, householdId: save.household_id }
  const recipes = yield* makeRecipeRepository.pipe(Effect.provideService(HouseholdScope, scope))
  const saved = yield* recipes.get(recipeId).pipe(Effect.option)
  if (
    Option.isNone(saved) ||
    (onto === "first" && saved.value.revisionNumber !== 1) ||
    (onto !== "first" && onto !== "current" && saved.value.revisionId !== onto) ||
    Option.isSome(saved.value.image)
  ) {
    return Option.none<RecipeRevisionId>()
  }

  // Only an open checkpoint takes entries. No other transaction sees it open.
  yield* sql`UPDATE agent_checkpoints SET state = 'Open', closed_at = NULL WHERE id = ${save.checkpoint_id}`
  const revised = yield* recipes
    .revise(saved.value.id, saved.value.revisionId, saved.value.content, Option.some(photo))
    .pipe(
      // Only the photo changes, and the Recipe keeps its origin.
      Effect.provideService(ChangeContext, { checkpoint: Option.some(save.checkpoint_id), origin: "member" }),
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
  yield* attachInCheckpoint(rows[0], saved_recipe_id, "first", photo)
})

/** A card saved in a checkpoint that has a photo its Recipe may lack. */
const Photographed = Schema.Struct({ ...SavedFromCard.fields, photo: RecipeImage })

export const SuggestionStoreLive = Layer.effect(
  SuggestionStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const attachPhotos = Effect.fn("SuggestionStore.attachPhotos")(function* (
      viewer: ChatViewer,
      checkpointId: AgentCheckpointId
    ) {
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              SELECT c.saved_recipe_id, c.card->'photo' AS photo, k.id AS checkpoint_id, k.author_id,
                k.household_id, k.closed_at::text AS closed_at
              FROM chat_cards c JOIN agent_checkpoints k ON k.id = c.saved_checkpoint_id
              WHERE k.id = ${checkpointId} AND k.household_id = ${viewer.householdId} AND k.state = 'Closed'
                AND c.saved_recipe_id IS NOT NULL AND c.card->>'photo' IS NOT NULL
              FOR UPDATE OF k
            `
            for (const row of rows) {
              const { photo, saved_recipe_id } = yield* Effect.orDie(Schema.decodeUnknownEffect(Photographed)(row))
              yield* attachInCheckpoint(row, saved_recipe_id, "current", photo).pipe(
                Effect.provideService(SqlClient.SqlClient, sql)
              )
            }
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    })

    const save = Effect.fn("SuggestionStore.save")(function* (
      viewer: ChatViewer,
      cardId: ChatCardId,
      within: SaveWithin = anywhere
    ) {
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
              SELECT c.card, c.saved_recipe_id, c.saved_checkpoint_id, m.holds_imported
              FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
              LEFT JOIN chat_messages m ON m.thread_id = c.thread_id AND m.position = c.position AND m.author = 'agent'
              WHERE c.id = ${cardId}
                AND c.card->>'_tag' = 'Suggestion'
                AND t.household_id = ${viewer.householdId}
                AND t.deleted_at IS NULL
                AND (t.member_id = ${viewer.memberId} OR t.shared_with_household)
                AND ${Option.match(within.thread, { onNone: () => sql`TRUE`, onSome: (id) => sql`t.id = ${id}` })}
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
            const checkpoint = Option.isSome(within.checkpoint) ? within.checkpoint.value : yield* checkpoints.open
            // The chef wrote the card. A card whose reply is not kept yet belongs to the turn still
            // running, which only that turn's own save knows the mark of.
            const written: RecipeOrigin =
              row.holds_imported === null
                ? within.origin === "chef"
                  ? "chef"
                  : "outside"
                : row.holds_imported
                  ? "outside"
                  : "chef"
            const recipe = yield* recipes.create(row.card.content, row.card.photo).pipe(
              Effect.provideService(ChangeContext, {
                checkpoint: Option.some(checkpoint),
                origin: mixedOrigin(written, within.origin)
              })
            )
            // A turn closes its own.
            if (Option.isNone(within.checkpoint)) {
              yield* Effect.orDie(checkpoints.close(checkpoint, Option.none()))
            }
            yield* sql`
              UPDATE chat_cards SET saved_recipe_id = ${recipe.id}, saved_checkpoint_id = ${checkpoint}
              WHERE id = ${cardId}
            `
            return { recipe, checkpointId: Option.some(checkpoint) }
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    })

    return SuggestionStore.of({ save, attachPhotos })
  })
)
