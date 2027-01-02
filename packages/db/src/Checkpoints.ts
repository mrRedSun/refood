import {
  AggregateKind,
  AggregateRef,
  AggregateVersion,
  AgentCheckpointId,
  CheckpointCart,
  CheckpointEntry,
  CheckpointNotUndoable,
  CheckpointState,
  MealPrepId,
  MemberId,
  planUndo,
  RecipeId,
  UndoConflict,
  type UndoStanding
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { appendEntry, type Change } from "./Entries.ts"
import { NotFound, UndoWindowPassed } from "./Errors.ts"
import { restoreHousehold } from "./Households.ts"
import { restoreKitchenNote } from "./KitchenNotes.ts"
import { lockMealPreps, restoreMealPrep } from "./MealPreps.ts"
import { lockPantry, restorePantryItem } from "./Pantry.ts"
import { restoreMealSlot, restoreWeeklyPlan } from "./Plans.ts"
import { restoreRecipe } from "./Recipes.ts"
import { undoWindowDays } from "./Retention.ts"
import { restoreShoppingList } from "./ShoppingLists.ts"
import { HouseholdScope } from "./Scope.ts"

/**
 * What an undo leaves for the caller: the cart change to reverse after the database part commits,
 * with the SilpoConnection whose cart it was.
 */
export interface UndoResult {
  readonly undoCheckpointId: AgentCheckpointId
  readonly cart: Option.Option<CheckpointCart>
}

/** A checkpoint as a list shows it: what it touched, never the content. */
export const CheckpointSummary = Schema.Struct({
  id: AgentCheckpointId,
  authorId: MemberId,
  state: CheckpointState,
  createdAt: Schema.DateTimeUtcFromString,
  changes: Schema.Array(AggregateRef),
  changesCart: Schema.Boolean
})
export type CheckpointSummary = typeof CheckpointSummary.Type

const CheckpointRow = Schema.Struct({
  ...CheckpointSummary.fields,
  createdAt: Schema.DateTimeUtcFromDate
})

/** The order in which undo locks aggregates of each kind, matching the order writes take them. */
const lockRank: Record<AggregateRef["kind"], number> = {
  Household: 0,
  MealPrep: 1,
  WeeklyPlan: 2,
  Recipe: 3,
  MealSlot: 4,
  ShoppingList: 5,
  KitchenNote: 6,
  PantryItem: 7
}

export class CheckpointRepository extends Context.Service<
  CheckpointRepository,
  {
    /** Opens a checkpoint for one agent turn, or one outside client's call. */
    readonly open: Effect.Effect<AgentCheckpointId>
    /** Closes a checkpoint at the end of its turn, with the cart change that took effect, if any. */
    readonly close: (id: AgentCheckpointId, cart: Option.Option<CheckpointCart>) => Effect.Effect<void, NotFound>
    readonly state: (id: AgentCheckpointId) => Effect.Effect<CheckpointState, NotFound>
    readonly summary: (id: AgentCheckpointId) => Effect.Effect<CheckpointSummary, NotFound>
    /** The Household's checkpoints that changed something, newest first. */
    readonly recent: (limit: number) => Effect.Effect<readonly CheckpointSummary[]>
    /**
     * Where Undo of each checkpoint would stand now, read without locking anything, so a history
     * can say so before a tap; the tap itself still decides. Checkpoints of another Household are
     * left out. A change to the cart is not foreseen: its undo applies to what it can.
     */
    readonly standings: (
      ids: readonly AgentCheckpointId[]
    ) => Effect.Effect<ReadonlyMap<AgentCheckpointId, UndoStanding>>
    /**
     * Undoes a closed checkpoint, all or nothing, in one transaction: a compare-and-set from
     * `Closed` to `Undone`, a version check of every entry, the restoring writes, and a checkpoint
     * that records the undo itself. Undo runs at most once; a second one is `CheckpointNotUndoable`.
     * When anything changed since, nothing is undone and the result is `UndoConflict`. A checkpoint
     * that closed more than the undo window ago is `UndoWindowPassed`.
     */
    readonly undo: (
      id: AgentCheckpointId
    ) => Effect.Effect<UndoResult, NotFound | CheckpointNotUndoable | UndoConflict | UndoWindowPassed>
  }
>()("@refood/db/CheckpointRepository") {}

const EntryRow = Schema.Struct({
  kind: Schema.String,
  aggregate_id: Schema.String,
  before: Schema.NullOr(Schema.Json),
  after: Schema.NullOr(Schema.Json),
  version_after: Schema.Int
})

const tableOf: Record<AggregateRef["kind"], string> = {
  Recipe: "recipes",
  WeeklyPlan: "weekly_plans",
  MealSlot: "meal_slots",
  ShoppingList: "shopping_lists",
  KitchenNote: "kitchen_notes",
  Household: "households",
  PantryItem: "pantry_items",
  MealPrep: "meal_preps"
}

/** A `CheckpointRepository` for the `HouseholdScope` in context, which it captures. */
export const makeCheckpointRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const readState = Effect.fnUntraced(function* (id: AgentCheckpointId) {
    const rows = yield* sql<{ state: string }>`
        SELECT state FROM agent_checkpoints WHERE id = ${id} AND household_id = ${scope.householdId}
      `
    const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new NotFound({ kind: "AgentCheckpoint" }))
    return yield* Schema.decodeUnknownEffect(CheckpointState)(row.state)
  })

  const open = run(
    Effect.gen(function* () {
      const rows = yield* sql<{ id: string }>`
          INSERT INTO agent_checkpoints (id, household_id, author_id, state)
          VALUES (gen_random_uuid(), ${scope.householdId}, ${scope.memberId}, 'Open')
          RETURNING id
        `
      return AgentCheckpointId.make(rows[0]?.id ?? "")
    })
  ).pipe(Effect.withSpan("CheckpointRepository.open"))

  const close = Effect.fn("CheckpointRepository.close")((id: AgentCheckpointId, cart: Option.Option<CheckpointCart>) =>
    run(
      Effect.gen(function* () {
        const diff = Option.match(cart, { onNone: () => null, onSome: (value) => JSON.stringify(value.diff) })
        const connection = Option.match(cart, { onNone: () => null, onSome: (value) => value.connectionId })
        const rows = yield* sql`
            UPDATE agent_checkpoints
            SET state = 'Closed', closed_at = now(), cart_diff = ${diff}::jsonb, cart_connection_id = ${connection}
            WHERE id = ${id} AND household_id = ${scope.householdId} AND state = 'Open'
            RETURNING id
          `
        if (rows.length === 0) {
          const state = yield* readState(id)
          yield* Effect.die(new Error(`Closing a checkpoint that is ${state}`))
        }
      })
    )
  )

  const state = Effect.fn("CheckpointRepository.state")((id: AgentCheckpointId) => run(readState(id)))

  const summaries = Effect.fnUntraced(function* (only: Option.Option<AgentCheckpointId>, limit: number) {
    const rows = yield* sql<Record<string, unknown>>`
      SELECT c.id, c.author_id AS "authorId", c.state, c.created_at AS "createdAt",
        c.cart_diff IS NOT NULL AS "changesCart",
        coalesce(
          (SELECT jsonb_agg(DISTINCT jsonb_build_object('kind', e.kind, 'id', e.aggregate_id))
           FROM checkpoint_entries e WHERE e.checkpoint_id = c.id),
          '[]'::jsonb
        ) AS changes
      FROM agent_checkpoints c
      WHERE c.household_id = ${scope.householdId}
        AND ${Option.match(only, {
          onNone: () =>
            sql`(c.cart_diff IS NOT NULL OR EXISTS (SELECT 1 FROM checkpoint_entries e WHERE e.checkpoint_id = c.id))`,
          onSome: (id) => sql`c.id = ${id}`
        })}
      ORDER BY c.created_at DESC, c.id
      LIMIT ${limit}
    `
    return yield* Schema.decodeUnknownEffect(Schema.Array(CheckpointRow))(rows)
  })

  const summary = Effect.fn("CheckpointRepository.summary")((id: AgentCheckpointId) =>
    run(
      Effect.flatMap(summaries(Option.some(id), 1), (rows) =>
        Effect.fromOption(Option.fromNullishOr(rows[0]), () => new NotFound({ kind: "AgentCheckpoint" }))
      )
    )
  )

  const recent = Effect.fn("CheckpointRepository.recent")((limit: number) => run(summaries(Option.none(), limit)))

  const StandingRow = Schema.Struct({ id: AgentCheckpointId, state: CheckpointState, within: Schema.Boolean })
  const LastEntryRow = Schema.Struct({
    checkpoint_id: AgentCheckpointId,
    kind: Schema.String,
    aggregate_id: Schema.String,
    version_after: Schema.Int
  })

  const standings = Effect.fn("CheckpointRepository.standings")((ids: readonly AgentCheckpointId[]) =>
    run(
      Effect.gen(function* () {
        const result = new Map<AgentCheckpointId, UndoStanding>()
        if (ids.length === 0) return result
        const rows = yield* Schema.decodeUnknownEffect(Schema.Array(StandingRow))(
          yield* sql`
            SELECT id, state,
              coalesce(purged_at IS NULL AND closed_at > now() - ${undoWindowDays} * interval '1 day', false) AS within
            FROM agent_checkpoints
            WHERE household_id = ${scope.householdId} AND id IN ${sql.in([...new Set(ids)])}
          `
        )
        const closed: AgentCheckpointId[] = []
        for (const row of rows) {
          if (row.state === "Undone") result.set(row.id, "undone")
          else if (row.state === "Open") result.set(row.id, "ready")
          else if (!row.within) result.set(row.id, "expired")
          else closed.push(row.id)
        }
        if (closed.length === 0) return result
        // What undo compares: the version each aggregate had after the checkpoint's last change to it.
        const entries = yield* Schema.decodeUnknownEffect(Schema.Array(LastEntryRow))(
          yield* sql`
            SELECT DISTINCT ON (checkpoint_id, kind, aggregate_id) checkpoint_id, kind, aggregate_id, version_after
            FROM checkpoint_entries
            WHERE checkpoint_id IN ${sql.in(closed)}
            ORDER BY checkpoint_id, kind, aggregate_id, position DESC
          `
        )
        const current = new Map<string, number>()
        for (const kind of new Set(entries.map((entry) => entry.kind))) {
          const table = tableOf[yield* Schema.decodeUnknownEffect(AggregateKind)(kind)]
          const wanted = entries.filter((entry) => entry.kind === kind).map((entry) => entry.aggregate_id)
          const versions = yield* sql<{ id: string; version: number }>`
            SELECT id::text AS id, version FROM ${sql(table)} WHERE id IN ${sql.in([...new Set(wanted)])}
          `
          for (const { id, version } of versions) current.set(`${kind}:${id}`, version)
        }
        for (const id of closed) {
          const changed = entries.some(
            (entry) =>
              entry.checkpoint_id === id && current.get(`${entry.kind}:${entry.aggregate_id}`) !== entry.version_after
          )
          result.set(id, changed ? "changedSince" : "ready")
        }
        return result
      })
    )
  )

  const currentVersion = Effect.fnUntraced(function* (ref: AggregateRef) {
    const table = sql(tableOf[ref.kind])
    const rows = yield* sql<{ version: number }>`SELECT version FROM ${table} WHERE id = ${ref.id} FOR UPDATE`
    // Rows are tombstoned, never deleted, so an entry's aggregate always exists.
    const row = yield* Effect.orDie(
      Effect.fromOption(Option.fromNullishOr(rows[0]), () => new Error(`Checkpoint entry names a missing ${ref.kind}`))
    )
    return AggregateVersion.make(row.version)
  })

  const restore = (ref: AggregateRef, before: Option.Option<unknown>, basedOn: AggregateVersion) => {
    switch (ref.kind) {
      case "Recipe":
        return restoreRecipe(RecipeId.make(ref.id), before, basedOn)
      case "WeeklyPlan":
        // A new plan for the same week since the delete: bringing the old one back would make two.
        return restoreWeeklyPlan(ref.id, before, basedOn).pipe(
          Effect.catchTag("SqlError", (error): Effect.Effect<never, UndoConflict | SqlError.SqlError> =>
            error.reason._tag === "UniqueViolation" && error.reason.constraint === "weekly_plans_week_idx"
              ? Effect.fail(new UndoConflict({ changedSince: [ref] }))
              : Effect.fail(error)
          )
        )
      case "MealSlot":
        return restoreMealSlot(ref.id, before, basedOn)
      case "ShoppingList":
        return restoreShoppingList(ref.id, before, basedOn)
      case "KitchenNote":
        return restoreKitchenNote(ref.id, before, basedOn)
      case "Household":
        return restoreHousehold(ref.id, before, basedOn)
      case "PantryItem":
        return restorePantryItem(ref.id, before, basedOn)
      case "MealPrep":
        return restoreMealPrep(MealPrepId.make(ref.id), before, basedOn)
    }
  }

  const undo = Effect.fn("CheckpointRepository.undo")((id: AgentCheckpointId) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const claimed = yield* sql<{ cart_diff: unknown; cart_connection_id: unknown }>`
              UPDATE agent_checkpoints SET state = 'Undone', undone_at = now()
              WHERE id = ${id} AND household_id = ${scope.householdId} AND state = 'Closed'
                AND purged_at IS NULL AND closed_at > now() - ${undoWindowDays} * interval '1 day'
              RETURNING cart_diff, cart_connection_id
            `
          const claim = yield* Effect.fromOption(Option.fromNullishOr(claimed[0]), () => undefined).pipe(
            Effect.catch(() =>
              Effect.flatMap(
                readState(id),
                (current): Effect.Effect<never, UndoWindowPassed | CheckpointNotUndoable> =>
                  current === "Closed"
                    ? Effect.fail(new UndoWindowPassed())
                    : Effect.fail(new CheckpointNotUndoable({ state: current }))
              )
            )
          )
          const rows = yield* sql`
              SELECT kind, aggregate_id, before, after, version_after FROM checkpoint_entries
              WHERE checkpoint_id = ${id} ORDER BY position
            `
          const entries = yield* Schema.decodeUnknownEffect(Schema.Array(CheckpointEntry))(
            (yield* Schema.decodeUnknownEffect(Schema.Array(EntryRow))(rows)).map((row) => ({
              ref: { kind: row.kind, id: row.aggregate_id },
              before: row.before,
              after: row.after,
              versionAfter: row.version_after
            }))
          )
          const versions = new Map<string, AggregateVersion>()
          // Locked in one global order, not entry order, so two undos that touch the same
          // aggregates can't deadlock. Kinds come in the order writes lock them (a slot write
          // holds its plan and Recipe before the slot), then ids.
          const keyOf = (entry: (typeof entries)[number]) => `${String(lockRank[entry.ref.kind])}:${entry.ref.id}`
          const lockOrder = [...entries].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0))
          let pantryLocked = false
          if (entries.some((entry) => entry.ref.kind === "MealPrep")) {
            yield* lockMealPreps
          }
          for (const entry of lockOrder) {
            // Before the first item, as every writer of the Pantry does.
            if (entry.ref.kind === "PantryItem" && !pantryLocked) {
              yield* lockPantry
              pantryLocked = true
            }
            versions.set(`${entry.ref.kind}:${entry.ref.id}`, yield* currentVersion(entry.ref))
          }
          const plan = planUndo(entries, (ref) => versions.get(`${ref.kind}:${ref.id}`) ?? AggregateVersion.make(0))
          const steps = yield* Effect.fromResult(plan)
          const undoRows = yield* sql<{ id: string }>`
              INSERT INTO agent_checkpoints (id, household_id, author_id, state, undo_of)
              VALUES (gen_random_uuid(), ${scope.householdId}, ${scope.memberId}, 'Open', ${id})
              RETURNING id
            `
          const undoId = AgentCheckpointId.make(undoRows[0]?.id ?? "")
          for (const step of steps) {
            const change = yield* restore(step.ref, step.restore, step.basedOn)
            const recorded: Change = { ref: step.ref, ...change }
            yield* appendEntry(undoId, recorded)
          }
          yield* sql`UPDATE agent_checkpoints SET state = 'Closed', closed_at = now() WHERE id = ${undoId}`
          const cart =
            claim.cart_diff === null
              ? Option.none()
              : Option.some(
                  yield* Schema.decodeUnknownEffect(CheckpointCart)({
                    connectionId: claim.cart_connection_id,
                    diff: claim.cart_diff
                  })
                )
          return { undoCheckpointId: undoId, cart }
        })
      )
    )
  )

  return CheckpointRepository.of({ summary, recent, open, close, state, standings, undo })
})

export const CheckpointRepositoryLive = Layer.effect(CheckpointRepository, makeCheckpointRepository)
