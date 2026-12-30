import { Data, Result, Schema } from "effect"
import { AggregateVersion } from "./Version.ts"

/**
 * Where an AgentCheckpoint stands: `Open` while its turn runs, `Closed` when the turn ends, and
 * `Undone` once undone. Undo is the compare-and-set from `Closed` to `Undone`, done in the same
 * transaction as the database part, so it runs at most once even for a cart-only checkpoint.
 */
export const CheckpointState = Schema.Literals(["Open", "Closed", "Undone"])
export type CheckpointState = typeof CheckpointState.Type

/** A checkpoint that is not `Closed` cannot be undone. Crosses HTTP and MCP, so it is a schema. */
export class CheckpointNotUndoable extends Schema.TaggedError<CheckpointNotUndoable>()("CheckpointNotUndoable", {
  state: Schema.Literals(["Open", "Undone"])
}) {}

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
  "Household"
])
export type AggregateKind = typeof AggregateKind.Type

/** Which aggregate an entry is about. */
export const AggregateRef = Schema.Struct({ kind: AggregateKind, id: Schema.String.check(Schema.isUUID()) })
export type AggregateRef = typeof AggregateRef.Type

/**
 * One change in an AgentCheckpoint. `before` is none for a creation and `after` is none for a
 * delete, which leaves a tombstone holding `before`. `versionAfter` is the version the change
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
export class UndoConflict extends Schema.TaggedError<UndoConflict>()("UndoConflict", {
  changedSince: Schema.Array(AggregateRef)
}) {}

/** One step of an undo: put the aggregate back to `restore`, or delete it again when that is none. */
export interface UndoStep {
  readonly ref: AggregateRef
  readonly restore: CheckpointEntry["before"]
  readonly basedOn: AggregateVersion
}

/**
 * Plans an undo, all or nothing. When any aggregate's current version differs from the version the
 * checkpoint left it at, nothing is undone and every such aggregate is named. Otherwise the steps
 * restore the earlier content, last change first. `currentVersion` gives each aggregate's version
 * now, its tombstone's for a deleted one.
 */
export const planUndo = (
  entries: readonly CheckpointEntry[],
  currentVersion: (ref: AggregateRef) => AggregateVersion
): Result.Result<readonly UndoStep[], UndoConflict> => {
  const changedSince = entries
    .filter((entry) => currentVersion(entry.ref) !== entry.versionAfter)
    .map((entry) => entry.ref)
  if (changedSince.length > 0) {
    return Result.fail(new UndoConflict({ changedSince }))
  }
  return Result.succeed(
    [...entries].reverse().map((entry) => ({ ref: entry.ref, restore: entry.before, basedOn: entry.versionAfter }))
  )
}
