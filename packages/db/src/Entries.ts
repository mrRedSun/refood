import type { AgentCheckpointId, AggregateRef, AggregateVersion } from "@refood/domain"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

/** One change to record in the open checkpoint, if the change belongs to one. */
export interface Change {
  readonly ref: AggregateRef
  readonly before: Option.Option<unknown>
  readonly after: Option.Option<unknown>
  readonly versionAfter: AggregateVersion
}

const asJson = (value: Option.Option<unknown>): string | null =>
  Option.match(value, { onNone: () => null, onSome: (json) => JSON.stringify(json) })

/**
 * Appends a change to the AgentCheckpoint named by the ambient `ChangeContext`. It must run in the
 * same transaction as the change itself, so both commit or neither does. A checkpoint that is not
 * open, or belongs to another Household, is a broken invariant of the caller, so it dies.
 */
export const recordChange = Effect.fnUntraced(function* (change: Change) {
  const context = yield* ChangeContext
  if (Option.isNone(context.checkpoint)) {
    return
  }
  yield* appendEntry(context.checkpoint.value, change)
})

/** Appends a change to a given checkpoint, which must be open in the caller's Household. */
export const appendEntry = Effect.fnUntraced(function* (checkpointId: AgentCheckpointId, change: Change) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const open = yield* sql<{ id: string }>`
    SELECT id FROM agent_checkpoints
    WHERE id = ${checkpointId} AND household_id = ${scope.householdId} AND state = 'Open'
    FOR UPDATE
  `
  if (open.length === 0) {
    yield* Effect.die(new Error("A change was recorded into a checkpoint that is not open in this Household"))
  }
  yield* sql`
    INSERT INTO checkpoint_entries (checkpoint_id, position, kind, aggregate_id, before, after, version_after)
    VALUES (
      ${checkpointId},
      (SELECT count(*) FROM checkpoint_entries WHERE checkpoint_id = ${checkpointId}),
      ${change.ref.kind},
      ${change.ref.id},
      ${asJson(change.before)}::jsonb,
      ${asJson(change.after)}::jsonb,
      ${change.versionAfter}
    )
  `
})
