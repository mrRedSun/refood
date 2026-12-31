import { type AggregateRef, AggregateVersion, nextVersion, RevisionConflict } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import type { SqlError } from "effect/sql"
import { recordChange } from "./Entries.ts"
import { NotFound } from "./Errors.ts"

// The versioned, soft-deleted aggregates other than a Recipe (KitchenNote, WeeklyPlan, MealSlot,
// ShoppingList, Household) are each one row whose editable fields are its state. A checkpoint
// entry stores that state as JSON, encoded by the aggregate's schema, so undo writes it back
// through the same schema. This module holds the steps they share; each repository supplies the
// SQL for its own table, already limited to the caller's Household.

/** A row as its repository locks it: its version and whether it is a tombstone. */
export interface LockedRow {
  readonly version: AggregateVersion
  readonly deleted: boolean
}

/** The SQL one aggregate needs, every statement limited to the caller's Household. */
export interface AggregateSql<S, R> {
  readonly kind: AggregateRef["kind"]
  readonly state: Schema.Codec<S, unknown>
  /** Locks the row, live or deleted, with `FOR UPDATE`; none when the Household has no such row. */
  readonly lock: (id: string) => Effect.Effect<Option.Option<LockedRow>, SqlError.SqlError | Schema.SchemaError, R>
  /** The row's state, live or deleted, in its encoded form. */
  readonly read: (id: string) => Effect.Effect<Option.Option<unknown>, SqlError.SqlError | Schema.SchemaError, R>
  /** Writes a state, a version and the tombstone flag to an existing row. */
  readonly write: (
    id: string,
    state: S,
    version: AggregateVersion,
    deleted: boolean
  ) => Effect.Effect<void, SqlError.SqlError | Schema.SchemaError, R>
}

const lockLive = <S, R>(spec: AggregateSql<S, R>, id: string, expected: AggregateVersion) =>
  spec.lock(id).pipe(
    Effect.map(Option.filter((row) => !row.deleted)),
    Effect.flatMap((row) => Effect.fromOption(row, () => new NotFound({ kind: spec.kind }))),
    Effect.flatMap((row) =>
      row.version === expected
        ? Effect.succeed(row)
        : Effect.fail(new RevisionConflict({ kind: spec.kind, current: row.version }))
    )
  )

/** Records the creation of a row that the caller has just inserted at version 0. */
export const recordCreate = <S, R>(spec: AggregateSql<S, R>, id: string, state: S) =>
  Effect.gen(function* () {
    const encoded = yield* Schema.encodeEffect(spec.state)(state)
    yield* recordChange({
      ref: { kind: spec.kind, id },
      before: Option.none(),
      after: Option.some(encoded),
      versionAfter: AggregateVersion.make(0)
    })
  })

/**
 * Replaces a live row's state when the caller's `expected` version is current, and records the
 * change. Runs inside the caller's transaction.
 */
export const updateState = <S, R>(spec: AggregateSql<S, R>, id: string, expected: AggregateVersion, state: S) =>
  Effect.gen(function* () {
    yield* lockLive(spec, id, expected)
    const before = yield* spec.read(id)
    const after = nextVersion(expected)
    yield* spec.write(id, state, after, false)
    const encoded = yield* Schema.encodeEffect(spec.state)(state)
    yield* recordChange({ ref: { kind: spec.kind, id }, before, after: Option.some(encoded), versionAfter: after })
    return after
  })

/** Turns a live row into a tombstone when `expected` is current, and records the change. */
export const removeRow = <S, R>(spec: AggregateSql<S, R>, id: string, expected: AggregateVersion) =>
  Effect.gen(function* () {
    yield* lockLive(spec, id, expected)
    const before = yield* spec.read(id)
    const state = yield* Effect.fromOption(before, () => new NotFound({ kind: spec.kind }))
    const decoded = yield* Schema.decodeUnknownEffect(spec.state)(state)
    const after = nextVersion(expected)
    yield* spec.write(id, decoded, after, true)
    yield* recordChange({ ref: { kind: spec.kind, id }, before, after: Option.none(), versionAfter: after })
  })

/**
 * Undo's restore step: puts back `before`, or tombstones the row when `before` is none (undoing a
 * creation). Returns the change, so the undo can record it in a checkpoint of its own.
 */
export const restoreRow = <S, R>(
  spec: AggregateSql<S, R>,
  id: string,
  before: Option.Option<unknown>,
  basedOn: AggregateVersion
) =>
  Effect.gen(function* () {
    const locked = yield* spec.lock(id)
    const row = yield* Effect.orDie(
      Effect.fromOption(locked, () => new Error(`Checkpoint entry names a missing ${spec.kind}`))
    )
    const current = yield* spec.read(id)
    const currentState = row.deleted ? Option.none() : current
    const after = nextVersion(basedOn)
    if (Option.isNone(before)) {
      const state = yield* Effect.orDie(Effect.fromOption(current, () => new Error(`${spec.kind} has no state`)))
      yield* spec.write(id, yield* Schema.decodeUnknownEffect(spec.state)(state), after, true)
      return { before: currentState, after: Option.none<unknown>(), versionAfter: after }
    }
    const state = yield* Schema.decodeUnknownEffect(spec.state)(before.value)
    yield* spec.write(id, state, after, false)
    return { before: currentState, after: Option.some(before.value), versionAfter: after }
  })
