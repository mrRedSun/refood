import { Effect } from "effect"
import { SqlClient, type SqlError, type Statement } from "effect/sql"

/** How long a checkpoint can be undone, and how long deleted content is kept for that (ADR 0002). */
export const undoWindowDays = 7

/** How long a turn may run. A checkpoint still open after this belongs to a turn whose process died. */
export const abandonedTurnMinutes = 30

/** What one purge run changed, for the log line the app writes. */
export interface PurgeReport {
  readonly closedAbandoned: number
  readonly checkpointsPurged: number
  readonly kitchenNotesPurged: number
  readonly pantryItemsPurged: number
  readonly mealSlotsPurged: number
  readonly revisionsPurged: number
  readonly mealPrepRevisionsPurged: number
  readonly chatThreadsPurged: number
  readonly leftMembersCleared: number
  readonly importJobsPurged: number
  readonly silpoAttemptsPurged: number
  readonly cookingTimersPurged: number
}

/**
 * Applies docs/ARCHITECTURE.md "Keeping and purging history" to every Household. It runs as a
 * system job, not as a Member, so it takes no `HouseholdScope`; it only ever removes content.
 *
 * - A checkpoint left open by a dead turn is closed, so it can still be undone within the window.
 * - After the undo window, a checkpoint's before and after states are purged, leaving what kind of
 *   aggregate changed, which one, who changed it and when.
 * - A KitchenNote deleted before the window keeps its tombstone without its text, a PantryItem
 *   without its name or what was said of it, a removed MealSlot without its state, and a Recipe
 *   deleted before the window keeps its revisions without content, macros or image, as a MealPrep
 *   does without content or the meals it covered. None is
 *   purged while a checkpoint that can still be undone names it, since undoing that checkpoint
 *   brings the content back. A checkpoint closes after the delete, so its window ends later.
 * - A chat thread deleted before the window loses its messages and title.
 * - A Member who left the Household loses their private data: body data and their own target,
 *   their private chat threads, their SilpoConnection, their sessions with the timers of their
 *   browsers, Telegram links and cooking sessions. What they wrote for the Household stays, with
 *   only their author id.
 * - An ImportJob started before the window is deleted with the text it was given and its draft. The
 *   Recipe it saved stays.
 * - A Silpo authorization nobody finished in time is deleted.
 * - What was known of a cooking timer for its notification is deleted a day after it ended.
 *
 * Each step runs in its own transaction and is idempotent, so a run that dies halfway is finished
 * by the next one, and one Household's backlog never holds every other row's locks.
 */
export const purgeExpired = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const window = sql`now() - ${undoWindowDays} * interval '1 day'`
  const step = <A>(statement: Effect.Effect<A, SqlError.SqlError>) => sql.withTransaction(statement)
  /** Whether a checkpoint that can still be undone names this aggregate. */
  const stillUndoable = (kind: string, id: Statement.Fragment) => sql`
    EXISTS (
      SELECT 1 FROM checkpoint_entries e JOIN agent_checkpoints c ON c.id = e.checkpoint_id
      WHERE c.purged_at IS NULL AND e.kind = ${kind} AND e.aggregate_id = ${id}
    )
  `

  const closed = yield* step(sql`
    UPDATE agent_checkpoints SET state = 'Closed', closed_at = now()
    WHERE state = 'Open' AND created_at < now() - ${abandonedTurnMinutes} * interval '1 minute'
    RETURNING id
  `)
  const checkpoints = yield* step(sql`
    WITH expired AS (
      UPDATE agent_checkpoints SET purged_at = now()
      WHERE purged_at IS NULL AND state <> 'Open' AND closed_at < ${window}
      RETURNING id
    )
    UPDATE checkpoint_entries SET before = NULL, after = NULL
    WHERE checkpoint_id IN (SELECT id FROM expired)
    RETURNING checkpoint_id
  `)
  const notes = yield* step(sql`
    UPDATE kitchen_notes SET text = NULL, purged_at = now()
    WHERE purged_at IS NULL AND deleted_at < ${window}
      AND NOT ${stillUndoable("KitchenNote", sql`kitchen_notes.id`)}
    RETURNING id
  `)
  const pantryItems = yield* step(sql`
    UPDATE pantry_items SET name = NULL, home_made = NULL, purged_at = now()
    WHERE purged_at IS NULL AND deleted_at < ${window}
      AND NOT ${stillUndoable("PantryItem", sql`pantry_items.id`)}
    RETURNING id
  `)
  // A removed slot's finishing steps or reheating note.
  const mealSlots = yield* step(sql`
    UPDATE meal_slots SET state = NULL
    WHERE state IS NOT NULL AND deleted_at < ${window}
      AND NOT ${stillUndoable("MealSlot", sql`meal_slots.id`)}
    RETURNING id
  `)
  const revisions = yield* step(sql`
    UPDATE recipe_revisions SET content = NULL, macro_override = NULL, image = NULL, purged_at = now()
    WHERE purged_at IS NULL
      AND recipe_id IN (
        SELECT r.id FROM recipes r
        WHERE r.deleted_at < ${window} AND NOT ${stillUndoable("Recipe", sql`r.id`)}
      )
    RETURNING id
  `)
  // A MealPrep is deleted from the app, or by undoing the turn that made it.
  const prepRevisions = yield* step(sql`
    UPDATE meal_prep_revisions SET content = NULL, covers = NULL, purged_at = now()
    WHERE purged_at IS NULL
      AND meal_prep_id IN (
        SELECT p.id FROM meal_preps p
        WHERE p.deleted_at < ${window} AND NOT ${stillUndoable("MealPrep", sql`p.id`)}
      )
    RETURNING id
  `)
  const threads = yield* step(sql`
    WITH expired AS (
      UPDATE chat_threads SET title = NULL
      WHERE deleted_at < ${window}
        AND (title IS NOT NULL OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = chat_threads.id))
      RETURNING id
    )
    DELETE FROM chat_messages WHERE thread_id IN (SELECT id FROM expired)
    RETURNING thread_id
  `)
  // A card holds what was said, so it goes with its thread's messages.
  yield* step(sql`
    DELETE FROM chat_cards WHERE thread_id IN (SELECT id FROM chat_threads WHERE deleted_at < ${window})
    RETURNING id
  `)
  const left = yield* step(
    Effect.gen(function* () {
      const leftMembers = sql`SELECT id FROM members WHERE left_at IS NOT NULL`
      const cleared = yield* Effect.all([
        sql`DELETE FROM member_private WHERE member_id IN (${leftMembers}) RETURNING member_id`,
        sql`
          UPDATE members SET daily_kcal_target = NULL
          WHERE left_at IS NOT NULL AND daily_kcal_target IS NOT NULL
          RETURNING id AS member_id
        `,
        sql`
          DELETE FROM chat_threads WHERE member_id IN (${leftMembers}) AND NOT shared_with_household
          RETURNING member_id
        `,
        sql`DELETE FROM silpo_connections WHERE member_id IN (${leftMembers}) RETURNING member_id`,
        sql`DELETE FROM member_sessions WHERE member_id IN (${leftMembers}) RETURNING member_id`,
        sql`DELETE FROM telegram_links WHERE member_id IN (${leftMembers}) RETURNING member_id`,
        sql`DELETE FROM cooking_sessions WHERE member_id IN (${leftMembers}) RETURNING member_id`
      ])
      return new Set(cleared.flat().map((row) => row["member_id"])).size
    })
  )
  const imports = yield* step(sql`DELETE FROM import_jobs WHERE created_at < ${window} RETURNING id`)
  const attempts = yield* step(sql`DELETE FROM silpo_auth_attempts WHERE expires_at < now() RETURNING state_hash`)
  const timers = yield* step(
    Effect.gen(function* () {
      const own = yield* sql`DELETE FROM browser_timers WHERE due_at < now() - interval '1 day' RETURNING key`
      const shared = yield* sql`
        DELETE FROM meal_prep_timers
        WHERE ends_at < now() - interval '1 day' OR member_id IN (SELECT id FROM members WHERE left_at IS NOT NULL)
        RETURNING meal_prep_id
      `
      // A report is kept as long as an older one could still come after it.
      yield* sql`
        DELETE FROM timer_reports r
        WHERE reported_at < now() - interval '1 day' AND NOT EXISTS (
          SELECT 1 FROM browser_timers t WHERE t.session_hash = r.session_hash AND t.source = r.source
        )
      `
      return own.length + shared.length
    })
  )
  return {
    closedAbandoned: closed.length,
    checkpointsPurged: new Set(checkpoints.map((row) => row["checkpoint_id"])).size,
    kitchenNotesPurged: notes.length,
    pantryItemsPurged: pantryItems.length,
    mealSlotsPurged: mealSlots.length,
    revisionsPurged: revisions.length,
    mealPrepRevisionsPurged: prepRevisions.length,
    chatThreadsPurged: new Set(threads.map((row) => row["thread_id"])).size,
    leftMembersCleared: left,
    importJobsPurged: imports.length,
    silpoAttemptsPurged: attempts.length,
    cookingTimersPurged: timers
  } satisfies PurgeReport
})
