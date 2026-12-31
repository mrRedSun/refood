import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/** How long a checkpoint can be undone, and how long deleted content is kept for that (ADR 0002). */
export const undoWindowDays = 7

/** How long a turn may run. A checkpoint still open after this belongs to a turn whose process died. */
export const abandonedTurnMinutes = 30

/** What one purge run changed, for the log line the app writes. */
export interface PurgeReport {
  readonly closedAbandoned: number
  readonly checkpointsPurged: number
  readonly kitchenNotesPurged: number
  readonly revisionsPurged: number
  readonly chatThreadsPurged: number
}

/**
 * Applies docs/ARCHITECTURE.md "Keeping and purging history" to every Household. It runs as a
 * system job, not as a Member, so it takes no `HouseholdScope`; it only ever removes content.
 *
 * - A checkpoint left open by a dead turn is closed, so it can still be undone within the window.
 * - After the undo window, a checkpoint's before and after states are purged, leaving what kind of
 *   aggregate changed, which one, who changed it and when.
 * - A KitchenNote deleted before the window keeps its tombstone without its text.
 * - A Recipe deleted before the window keeps its revisions without content, macros or image.
 * - A chat thread deleted before the window loses its messages and title.
 *
 * Each step is idempotent, so a run that dies halfway is finished by the next one.
 */
export const purgeExpired = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const window = sql`now() - ${undoWindowDays} * interval '1 day'`
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const closed = yield* sql`
        UPDATE agent_checkpoints SET state = 'Closed', closed_at = now()
        WHERE state = 'Open' AND created_at < now() - ${abandonedTurnMinutes} * interval '1 minute'
        RETURNING id
      `
      const checkpoints = yield* sql`
        WITH expired AS (
          UPDATE agent_checkpoints SET purged_at = now()
          WHERE purged_at IS NULL AND state <> 'Open' AND closed_at < ${window}
          RETURNING id
        )
        UPDATE checkpoint_entries SET before = NULL, after = NULL
        WHERE checkpoint_id IN (SELECT id FROM expired)
        RETURNING checkpoint_id
      `
      const notes = yield* sql`
        UPDATE kitchen_notes SET text = NULL, purged_at = now()
        WHERE purged_at IS NULL AND deleted_at < ${window}
        RETURNING id
      `
      const revisions = yield* sql`
        UPDATE recipe_revisions SET content = NULL, macro_override = NULL, image = NULL, purged_at = now()
        WHERE purged_at IS NULL AND recipe_id IN (SELECT id FROM recipes WHERE deleted_at < ${window})
        RETURNING id
      `
      const threads = yield* sql`
        WITH expired AS (
          UPDATE chat_threads SET title = NULL
          WHERE deleted_at < ${window}
            AND (title IS NOT NULL OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = chat_threads.id))
          RETURNING id
        )
        DELETE FROM chat_messages WHERE thread_id IN (SELECT id FROM expired)
        RETURNING thread_id
      `
      return {
        closedAbandoned: closed.length,
        checkpointsPurged: new Set(checkpoints.map((row) => row["checkpoint_id"])).size,
        kitchenNotesPurged: notes.length,
        revisionsPurged: revisions.length,
        chatThreadsPurged: new Set(threads.map((row) => row["thread_id"])).size
      } satisfies PurgeReport
    })
  )
})
