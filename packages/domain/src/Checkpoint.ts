import { Data, Result, Schema } from "effect"
import { AggregateVersion } from "./Version.ts"

/**
 * Where an AgentCheckpoint stands: `Open` while its turn runs, `Closed` when the turn ends, and
 * `Undone` once undone. Undo is the compare-and-set from `Closed` to `Undone`, done in the same
 * transaction as the database part, so it runs at most once even for a cart-only checkpoint.
 */
export const CheckpointState = Schema.Literals(["Open", "Closed", "Undone"])
export type CheckpointState = typeof CheckpointState.Type

/**
 * Whether Undo of a checkpoint would go through now, as a history shows it before anyone taps:
 * `ready`, already `undone`, `changedSince` when a later change to one of its aggregates stands in
 * the way, or `expired` once the undo window has passed. An open checkpoint reads as `ready`: its
 * Undo says that it is still running.
 */
export const UndoStanding = Schema.Literals(["ready", "undone", "changedSince", "expired"])
export type UndoStanding = typeof UndoStanding.Type

/** A checkpoint that is not `Closed` cannot be undone. Crosses HTTP and MCP, so it is a schema. */
export class CheckpointNotUndoable extends Schema.TaggedError<CheckpointNotUndoable>()(
  "CheckpointNotUndoable",
  { state: Schema.Literals(["Open", "Undone"]) },
  { httpApiStatus: 409 }
) {}

/** A checkpoint can be closed only while its turn is open. A broken invariant, so it stays in memory. */
export class CheckpointNotOpen extends Data.TaggedError("CheckpointNotOpen")<{ readonly state: CheckpointState }> {}

export const closeCheckpoint = (state: CheckpointState): Result.Result<"Closed", CheckpointNotOpen> =>
  state === "Open" ? Result.succeed("Closed") : Result.fail(new CheckpointNotOpen({ state }))

export const undoCheckpoint = (state: CheckpointState): Result.Result<"Undone", CheckpointNotUndoable> => {
  switch (state) {
    case "Closed":
      return Result.succeed("Undone")
    case "Open":
    case "Undone":
      return Result.fail(new CheckpointNotUndoable({ state }))
  }
}

/** The kinds of aggregate an AgentCheckpoint can change. */
export const AggregateKind = Schema.Literals([
  "Recipe",
  "WeeklyPlan",
  "MealSlot",
  "ShoppingList",
  "KitchenNote",
  "Household",
  "PantryItem",
  "MealPrep"
])
export type AggregateKind = typeof AggregateKind.Type

/** Which aggregate an entry is about. */
export const AggregateRef = Schema.Struct({ kind: AggregateKind, id: Schema.String.check(Schema.isUUID()) })
export type AggregateRef = typeof AggregateRef.Type

/**
 * One change in an AgentCheckpoint. `before` is none for a creation and `after` is none for a
 * delete, which leaves a tombstone holding `before`. Aggregate states are JSON objects, so a JSON
 * `null` never stands for a state and `null` can mean "none". `versionAfter` is the version the change
 * produced, which undo compares with the current one.
 */
export const CheckpointEntry = Schema.Struct({
  ref: AggregateRef,
  before: Schema.OptionFromNullOr(Schema.Json),
  after: Schema.OptionFromNullOr(Schema.Json),
  versionAfter: AggregateVersion
})
export type CheckpointEntry = typeof CheckpointEntry.Type

/** A later change got in the way of undo. Names every aggregate that changed since the checkpoint. */
export class UndoConflict extends Schema.TaggedError<UndoConflict>()(
  "UndoConflict",
  { changedSince: Schema.Array(AggregateRef) },
  { httpApiStatus: 409 }
) {}

/** One step of an undo: put the aggregate back to `restore`, or delete it again when that is none. */
export interface UndoStep {
  readonly ref: AggregateRef
  readonly restore: CheckpointEntry["before"]
  readonly basedOn: AggregateVersion
}

/**
 * Plans an undo, all or nothing. A turn can change one aggregate several times, so entries are
 * grouped by aggregate: the aggregate must still be at the version its last entry produced, and
 * undo restores what its first entry found, in one step based on that last version. When any
 * aggregate moved on since, nothing is undone and every such aggregate is named. Steps run in the
 * reverse order of each aggregate's last change. `currentVersion` gives each aggregate's version
 * now, its tombstone's for a deleted one.
 */
export const planUndo = (
  entries: readonly CheckpointEntry[],
  currentVersion: (ref: AggregateRef) => AggregateVersion
): Result.Result<readonly UndoStep[], UndoConflict> => {
  const byRef = new Map<string, { ref: AggregateRef; first: CheckpointEntry; last: CheckpointEntry; order: number }>()
  entries.forEach((entry, order) => {
    const key = `${entry.ref.kind}:${entry.ref.id}`
    const seen = byRef.get(key)
    byRef.set(
      key,
      seen === undefined ? { ref: entry.ref, first: entry, last: entry, order } : { ...seen, last: entry, order }
    )
  })
  const groups = [...byRef.values()]
  const changedSince = groups
    .filter((group) => currentVersion(group.ref) !== group.last.versionAfter)
    .map((group) => group.ref)
  if (changedSince.length > 0) {
    return Result.fail(new UndoConflict({ changedSince }))
  }
  return Result.succeed(
    groups
      .sort((left, right) => right.order - left.order)
      .map((group) => ({ ref: group.ref, restore: group.first.before, basedOn: group.last.versionAfter }))
  )
}
