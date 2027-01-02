import {
  AgentCheckpointId,
  type ChatCardId,
  type ChatViewer,
  decidePhotoApply,
  pantryLineChange,
  type PantryFull,
  PantryPhotoApplied,
  type PantryPhotoApplyRequest,
  PantryPhotoNotFound,
  PantryPhotoStale,
  PantryPhotoSuperseded,
  ToolCard
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { makeCheckpointRepository } from "./Checkpoints.ts"
import { makePantryRepository } from "./Pantry.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

/** Applying what a photo showed to the Pantry, from its card, when the Member taps it. */
export class PantryPhotoStore extends Context.Service<
  PantryPhotoStore,
  {
    /**
     * Writes what was ticked as one AgentCheckpoint and marks the card applied, in one transaction,
     * only if the Pantry still comes to what the request expects. A card already applied answers with
     * what was written then and changes nothing, unless that was undone. Only the thread's owner
     * applies, and only the latest card of a thread.
     */
    readonly apply: (
      viewer: ChatViewer,
      cardId: ChatCardId,
      request: PantryPhotoApplyRequest
    ) => Effect.Effect<PantryPhotoApplied, PantryPhotoNotFound | PantryPhotoSuperseded | PantryPhotoStale | PantryFull>
  }
>()("@refood/db/PantryPhotoStore") {}

const Row = Schema.Struct({
  card: ToolCard.cases.PantryPhoto,
  applied_checkpoint_id: Schema.NullOr(AgentCheckpointId),
  /** Whether that checkpoint's changes still stand. */
  stands: Schema.Boolean,
  superseded: Schema.Boolean
})

const encodeApplied = Schema.encodeEffect(PantryPhotoApplied)

export const PantryPhotoStoreLive = Layer.effect(
  PantryPhotoStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const apply = Effect.fn("PantryPhotoStore.apply")(function* (
      viewer: ChatViewer,
      cardId: ChatCardId,
      request: PantryPhotoApplyRequest
    ) {
      const scope = { memberId: viewer.memberId, householdId: viewer.householdId }
      const scoped = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | HouseholdScope>) =>
        effect.pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(HouseholdScope, scope))
      const pantry = yield* scoped(makePantryRepository)
      const checkpoints = yield* scoped(makeCheckpointRepository)

      // The card is locked first, so of two taps at once one finds it applied.
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              SELECT c.card, c.applied_checkpoint_id,
                coalesce(k.state <> 'Undone', FALSE) AS stands,
                EXISTS (
                  SELECT 1 FROM chat_cards n
                  WHERE n.thread_id = c.thread_id AND n.position > c.position AND n.card->>'_tag' = 'PantryPhoto'
                ) AS superseded
              FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
              LEFT JOIN agent_checkpoints k ON k.id = c.applied_checkpoint_id
              WHERE c.id = ${cardId}
                AND c.card->>'_tag' = 'PantryPhoto'
                AND t.member_id = ${viewer.memberId}
                AND t.household_id = ${viewer.householdId}
                AND t.deleted_at IS NULL
              FOR UPDATE OF c
            `
            const found = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new PantryPhotoNotFound())
            const { card, stands, superseded } = yield* Effect.orDie(Schema.decodeUnknownEffect(Row)(found))
            if (stands && Option.isSome(card.applied)) return card.applied.value
            if (superseded) yield* new PantryPhotoSuperseded()

            const checkpointId = yield* checkpoints.open
            const { changed } = yield* pantry
              .applyTo((items) => {
                const decided = decidePhotoApply(items, card.proposal.places, request)
                return decided._tag === "Write" ? Result.succeed(decided.changes) : Result.fail(new PantryPhotoStale())
              })
              .pipe(
                Effect.provideService(ChangeContext, { checkpoint: Option.some(checkpointId), origin: "member" }),
                // The changes name the items as they were read under this lock, amounts in the Pantry's
                // own units and no Recipe, so none of these can come of them.
                Effect.catchTags({
                  PantryItemNotFound: Effect.die,
                  RevisionConflict: Effect.die,
                  PantryUnitNotConvertible: Effect.die,
                  PantryUnitMismatch: Effect.die,
                  PantryAmountTooLarge: Effect.die,
                  PantryRecipeNotFound: Effect.die
                })
              )
            yield* Effect.orDie(checkpoints.close(checkpointId, Option.none()))
            const applied: PantryPhotoApplied = {
              at: yield* DateTime.now,
              checkpointId,
              changes: changed.map(pantryLineChange)
            }
            const encoded = JSON.stringify(yield* Effect.orDie(encodeApplied(applied)))
            yield* sql`
              UPDATE chat_cards
              SET card = jsonb_set(card, '{applied}', ${encoded}::jsonb), applied_checkpoint_id = ${checkpointId}
              WHERE id = ${cardId}
            `
            return applied
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    })

    return PantryPhotoStore.of({ apply })
  })
)
