import {
  AggregateVersion,
  nextVersion,
  HomeMade,
  type HouseholdId,
  type PantryAmount,
  type PantryChange,
  type PantryFields,
  PantryItem,
  PantryItemChange,
  PantryItemId,
  PantryName,
  PantryPlace,
  PantryRecipeNotFound,
  PantryStock,
  type PantryRefusal,
  type RecipeId,
  type PantryWrite,
  planPantry,
  sortPantry
} from "@refood/domain"
import { Context, Effect, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { recordChange } from "./Entries.ts"
import { NotFound } from "./Errors.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

/** What a PantryItem's checkpoint entries store. */
const ItemState = Schema.Struct({
  name: PantryName,
  place: PantryPlace,
  stock: PantryStock,
  // Entries stored before food could be made at home say nothing of it.
  homeMade: Schema.OptionFromNullOr(HomeMade).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)))
})
type ItemState = typeof ItemState.Type

interface Row {
  readonly name: string | null
  readonly place: string
  readonly quantity: number | null
  readonly unit: string | null
  readonly level: string | null
  readonly home_made: unknown
}

const encodedStock = ({ quantity, unit, level }: Row) =>
  level === null ? { _tag: "Measured", amount: { quantity, unit } } : { _tag: "Staple", level }

const encodeHomeMade = Schema.encodeSync(Schema.OptionFromNullOr(HomeMade))

const homeMadeColumn = (homeMade: Option.Option<HomeMade>): string | null =>
  Option.isNone(homeMade) ? null : JSON.stringify(encodeHomeMade(homeMade))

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
      SELECT name, place, quantity, unit, level, home_made FROM pantry_items
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    // A purged item keeps its row but no name, so there is nothing to restore.
    return Option.map(
      Option.filter(Option.fromNullishOr(rows[0]), (row) => row.name !== null),
      (row) => ({ name: row.name, place: row.place, stock: encodedStock(row), homeMade: row.home_made })
    )
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const stock = columnsOf(state.stock)
    yield* sql`
      UPDATE pantry_items SET name = ${state.name}, place = ${state.place}, quantity = ${stock.quantity},
        unit = ${stock.unit}, level = ${stock.level}, home_made = ${homeMadeColumn(state.homeMade)}::jsonb,
        version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a PantryItem. */
export const restorePantryItem = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(itemSql, id, before, basedOn)

/**
 * Brings a removed item back holding `amount`, as putting back what a meal took does. An item that
 * is there, or was purged, stays as it is. The caller holds `lockPantry`.
 */
export const revivePantryItem = Effect.fnUntraced(function* (id: PantryItemId, amount: PantryAmount) {
  const locked = yield* itemSql.lock(id)
  const row = yield* itemSql.read(id)
  if (Option.isNone(locked) || !locked.value.deleted || Option.isNone(row)) {
    return
  }
  const removed = yield* Schema.decodeUnknownEffect(ItemState)(row.value)
  const state: ItemState = { ...removed, stock: PantryStock.cases.Measured.make({ amount }) }
  const versionAfter = nextVersion(locked.value.version)
  yield* itemSql.write(id, state, versionAfter, false)
  const after = yield* Schema.encodeEffect(ItemState)(state)
  // There was no live item before, so undoing this removes it again.
  yield* recordChange({
    ref: { kind: "PantryItem", id },
    before: Option.none(),
    after: Option.some(after),
    versionAfter
  })
})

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
    SELECT id, household_id AS "householdId", name, place, quantity, unit, level, home_made AS "homeMade", version
    FROM pantry_items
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

  /** Refuses to link food to a Recipe the Household does not have, when the link is new. */
  const checkRecipe = Effect.fnUntraced(function* (fields: PantryFields, before: Option.Option<RecipeId>) {
    const recipeId = Option.flatMap(fields.homeMade, (homeMade) => homeMade.recipeId)
    if (Option.isNone(recipeId) || Option.contains(before, recipeId.value)) {
      return
    }
    const recipes = yield* sql`
      SELECT 1 FROM recipes
      WHERE id = ${recipeId.value} AND household_id = ${scope.householdId} AND deleted_at IS NULL
    `
    if (recipes.length === 0) {
      yield* Effect.fail(new PantryRecipeNotFound({ recipeId: recipeId.value }))
    }
  })

  const create = Effect.fnUntraced(function* (fields: PantryFields) {
    yield* checkRecipe(fields, Option.none())
    const stock = columnsOf(fields.stock)
    const rows = yield* sql<{ id: string }>`
      INSERT INTO pantry_items (id, household_id, name, place, quantity, unit, level, home_made)
      VALUES (
        gen_random_uuid(), ${scope.householdId}, ${fields.name}, ${fields.place},
        ${stock.quantity}, ${stock.unit}, ${stock.level}, ${homeMadeColumn(fields.homeMade)}::jsonb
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
        const linked = Option.flatMap(before.homeMade, (homeMade) => homeMade.recipeId)
        return checkRecipe(fields, linked).pipe(
          Effect.andThen(updateState(itemSql, before.id, before.version, fields)),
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
          const { origin } = yield* ChangeContext
          const planned = yield* Effect.fromResult(planPantry(items, changes, origin))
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
