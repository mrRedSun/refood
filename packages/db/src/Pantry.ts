import {
  AggregateVersion,
  type HouseholdId,
  type PantryChange,
  type PantryFields,
  PantryItem,
  PantryItemChange,
  PantryItemId,
  PantryName,
  PantryPlace,
  PantryStock,
  type PantryRefusal,
  type PantryWrite,
  planPantry,
  sortPantry
} from "@refood/domain"
import { Context, Effect, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { type ChangeContext, HouseholdScope } from "./Scope.ts"

/** What a PantryItem's checkpoint entries store. */
const ItemState = Schema.Struct({ name: PantryName, place: PantryPlace, stock: PantryStock })
type ItemState = typeof ItemState.Type

interface Row {
  readonly name: string | null
  readonly place: string
  readonly quantity: number | null
  readonly unit: string | null
  readonly level: string | null
}

const encodedStock = ({ quantity, unit, level }: Row) =>
  level === null ? { _tag: "Measured", amount: { quantity, unit } } : { _tag: "Staple", level }

const columnsOf = (stock: PantryStock) =>
  stock._tag === "Staple"
    ? { quantity: null, unit: null, level: stock.level }
    : { quantity: stock.amount.quantity, unit: stock.amount.unit, level: null }

const itemSql: AggregateSql<ItemState, SqlClient.SqlClient | HouseholdScope> = {
  kind: "PantryItem",
  state: ItemState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM pantry_items
      WHERE id = ${id} AND household_id = ${scope.householdId}
      FOR UPDATE
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
      version: AggregateVersion.make(row.version),
      deleted: row.deleted
    }))
  }),
  read: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<Row>`
      SELECT name, place, quantity, unit, level FROM pantry_items
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    // A purged item keeps its row but no name, so there is nothing to restore.
    return Option.map(
      Option.filter(Option.fromNullishOr(rows[0]), (row) => row.name !== null),
      (row) => ({ name: row.name, place: row.place, stock: encodedStock(row) })
    )
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const stock = columnsOf(state.stock)
    yield* sql`
      UPDATE pantry_items SET name = ${state.name}, place = ${state.place}, quantity = ${stock.quantity},
        unit = ${stock.unit}, level = ${stock.level}, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a PantryItem. */
export const restorePantryItem = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(itemSql, id, before, basedOn)

/**
 * Makes the Household's Pantry wait for other writers of it until the transaction ends. Every
 * write of PantryItems takes it before it locks an item, so that two Adds of one new food cannot
 * both find it missing. A transaction that also locks a ShoppingList or any other aggregate locks
 * that first, as undo does.
 */
export const lockPantry = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pantry:${scope.householdId}`}, 0))`
})

export interface PantryApplied {
  /** Every item afterwards, by place and then name. */
  readonly items: readonly PantryItem[]
  /** What the changes did, one entry for each item that ends other than it began. */
  readonly changed: readonly PantryItemChange[]
}

/** The Household's Pantry. */
export class PantryRepository extends Context.Service<
  PantryRepository,
  {
    /** The live items, by place and then name. */
    readonly list: Effect.Effect<readonly PantryItem[]>
    readonly get: (id: PantryItemId) => Effect.Effect<PantryItem, NotFound>
    /**
     * Applies changes in one transaction, all or nothing, recording each item in the open
     * checkpoint. Inside a caller's transaction it is part of that one.
     */
    readonly apply: (changes: readonly PantryChange[]) => Effect.Effect<PantryApplied, PantryRefusal, ChangeContext>
    /**
     * Applies the changes `decide` makes of the live items, oldest first, which it reads under the
     * same lock the changes are written under.
     */
    readonly applyTo: <E>(
      decide: (items: readonly PantryItem[]) => Result.Result<readonly PantryChange[], E>
    ) => Effect.Effect<PantryApplied, PantryRefusal | E, ChangeContext>
  }
>()("@refood/db/PantryRepository") {}

const decodeItems = Schema.decodeUnknownEffect(Schema.Array(PantryItem))

/** A Household's live items, oldest first. */
const livePantry = Effect.fnUntraced(function* (householdId: HouseholdId) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<Row & Record<string, unknown>>`
    SELECT id, household_id AS "householdId", name, place, quantity, unit, level, version FROM pantry_items
    WHERE household_id = ${householdId} AND deleted_at IS NULL
    ORDER BY created_at, id
  `
  return yield* decodeItems(rows.map((row) => ({ ...row, stock: encodedStock(row) })))
})

/** A Household's Pantry as it is listed, for what only reads it. */
export const readPantry = (householdId: HouseholdId) => Effect.map(livePantry(householdId), sortPantry)

/** A `PantryRepository` for the `HouseholdScope` in context, which it captures. */
export const makePantryRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const live = livePantry(scope.householdId).pipe(Effect.provideService(SqlClient.SqlClient, sql))

  const list = run(Effect.map(live, sortPantry)).pipe(Effect.withSpan("PantryRepository.list"))

  const get = Effect.fn("PantryRepository.get")((id: PantryItemId) =>
    run(
      Effect.flatMap(live, (items) =>
        Effect.fromOption(
          Option.fromNullishOr(items.find((item) => item.id === id)),
          () => new NotFound({ kind: "PantryItem" })
        )
      )
    )
  )

  const create = Effect.fnUntraced(function* (fields: PantryFields) {
    const stock = columnsOf(fields.stock)
    const rows = yield* sql<{ id: string }>`
      INSERT INTO pantry_items (id, household_id, name, place, quantity, unit, level)
      VALUES (
        gen_random_uuid(), ${scope.householdId}, ${fields.name}, ${fields.place},
        ${stock.quantity}, ${stock.unit}, ${stock.level}
      )
      RETURNING id
    `
    const id = PantryItemId.make(rows[0]?.id ?? "")
    yield* recordCreate(itemSql, id, fields)
    const item: PantryItem = { ...fields, id, householdId: scope.householdId, version: AggregateVersion.make(0) }
    const added: PantryItemChange = PantryItemChange.cases.Added.make({ after: item })
    return added
  })

  const write = (planned: PantryWrite) => {
    switch (planned._tag) {
      case "Create":
        return create(planned.fields)
      case "Update": {
        const { before, fields } = planned
        return updateState(itemSql, before.id, before.version, fields).pipe(
          Effect.map((version): PantryItemChange =>
            PantryItemChange.cases.Changed.make({ before, after: { ...before, ...fields, version } })
          )
        )
      }
      case "Remove": {
        const { before, shortBy } = planned
        return removeRow(itemSql, before.id, before.version).pipe(
          Effect.map((): PantryItemChange => PantryItemChange.cases.Removed.make({ before, shortBy }))
        )
      }
    }
  }

  const applyTo = <E>(decide: (items: readonly PantryItem[]) => Result.Result<readonly PantryChange[], E>) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockPantry
          // Rows are locked in id order, the order undo takes them in.
          yield* sql`
            SELECT id FROM pantry_items
            WHERE household_id = ${scope.householdId} AND deleted_at IS NULL
            ORDER BY id FOR UPDATE
          `
          const items = yield* live
          const changes = yield* Effect.fromResult(decide(items))
          const planned = yield* Effect.fromResult(planPantry(items, changes))
          const changed = yield* Effect.forEach(planned, write, { concurrency: 1 }).pipe(
            // The items are locked at the versions the plan was made from.
            Effect.catchTags({ NotFound: Effect.die, RevisionConflict: Effect.die })
          )
          return { items: sortPantry(yield* live), changed }
        })
      )
    ).pipe(Effect.withSpan("PantryRepository.apply"))

  const apply = (changes: readonly PantryChange[]) => applyTo<never>(() => Result.succeed(changes))

  return PantryRepository.of({ list, get, apply, applyTo })
})

export const PantryRepositoryLive = Layer.effect(PantryRepository, makePantryRepository)
