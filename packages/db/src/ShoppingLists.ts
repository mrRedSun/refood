import {
  AggregateVersion,
  type RevisionConflict,
  ShoppingList,
  ShoppingListId,
  ShoppingListItem,
  WeeklyPlanId
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { type ChangeContext, HouseholdScope } from "./Scope.ts"

/** What a ShoppingList's checkpoint entries store: the plan it was made for and its items. */
const ListState = Schema.Struct({
  weeklyPlanId: Schema.OptionFromNullOr(WeeklyPlanId),
  items: Schema.Array(ShoppingListItem)
})
type ListState = typeof ListState.Type

const encodeItems = Schema.encodeEffect(Schema.Array(ShoppingListItem))

const listSql: AggregateSql<ListState, SqlClient.SqlClient | HouseholdScope> = {
  kind: "ShoppingList",
  state: ListState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM shopping_lists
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
    const rows = yield* sql<{ weekly_plan_id: string | null; items: unknown }>`
      SELECT weekly_plan_id, items FROM shopping_lists WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({ weeklyPlanId: row.weekly_plan_id, items: row.items }))
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const items = yield* encodeItems(state.items)
    yield* sql`
      UPDATE shopping_lists SET weekly_plan_id = ${Option.getOrNull(state.weeklyPlanId)},
        items = ${JSON.stringify(items)}::jsonb, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a ShoppingList. */
export const restoreShoppingList = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(listSql, id, before, basedOn)

/** The Household's ShoppingLists. Items are replaced as a whole, at a version the writer read. */
export class ShoppingListRepository extends Context.Service<
  ShoppingListRepository,
  {
    readonly get: (id: ShoppingListId) => Effect.Effect<ShoppingList, NotFound>
    /** The live list made for a plan, if there is one; the newest when there are several. */
    readonly forPlan: (planId: WeeklyPlanId) => Effect.Effect<Option.Option<ShoppingList>>
    /** The Household's newest live list, whatever it was made for. */
    readonly latest: Effect.Effect<Option.Option<ShoppingList>>
    readonly create: (
      weeklyPlanId: Option.Option<WeeklyPlanId>,
      items: readonly ShoppingListItem[]
    ) => Effect.Effect<ShoppingList, NotFound, ChangeContext>
    readonly setItems: (
      id: ShoppingListId,
      expected: AggregateVersion,
      items: readonly ShoppingListItem[]
    ) => Effect.Effect<ShoppingList, NotFound | RevisionConflict, ChangeContext>
    readonly remove: (
      id: ShoppingListId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
  }
>()("@refood/db/ShoppingListRepository") {}

const decodeLists = Schema.decodeUnknownEffect(Schema.Array(ShoppingList))

/** A `ShoppingListRepository` for the `HouseholdScope` in context, which it captures. */
export const makeShoppingListRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const columns = sql`id, household_id AS "householdId", weekly_plan_id AS "weeklyPlanId", items, version`

  const read = (id: string) =>
    Effect.gen(function* () {
      const rows = yield* sql`
          SELECT ${columns} FROM shopping_lists
          WHERE id = ${id} AND household_id = ${scope.householdId} AND deleted_at IS NULL
        `
      const [list] = yield* decodeLists(rows)
      return yield* Effect.fromOption(Option.fromNullishOr(list), () => new NotFound({ kind: "ShoppingList" }))
    })

  const checkPlan = Effect.fnUntraced(function* (planId: Option.Option<WeeklyPlanId>) {
    if (Option.isNone(planId)) {
      return
    }
    const rows = yield* sql`
        SELECT 1 FROM weekly_plans
        WHERE id = ${planId.value} AND household_id = ${scope.householdId} AND deleted_at IS NULL
      `
    if (rows.length === 0) {
      yield* Effect.fail(new NotFound({ kind: "WeeklyPlan" }))
    }
  })

  const get = Effect.fn("ShoppingListRepository.get")((id: ShoppingListId) => run(read(id)))

  const forPlan = Effect.fn("ShoppingListRepository.forPlan")((planId: WeeklyPlanId) =>
    run(
      Effect.gen(function* () {
        const rows = yield* sql`
            SELECT ${columns} FROM shopping_lists
            WHERE weekly_plan_id = ${planId} AND household_id = ${scope.householdId} AND deleted_at IS NULL
            ORDER BY created_at DESC, id
            LIMIT 1
          `
        const [list] = yield* decodeLists(rows)
        return Option.fromNullishOr(list)
      })
    )
  )

  const latest = run(
    Effect.gen(function* () {
      const rows = yield* sql`
          SELECT ${columns} FROM shopping_lists
          WHERE household_id = ${scope.householdId} AND deleted_at IS NULL
          ORDER BY created_at DESC, id
          LIMIT 1
        `
      const [list] = yield* decodeLists(rows)
      return Option.fromNullishOr(list)
    })
  ).pipe(Effect.withSpan("ShoppingListRepository.latest"))

  const create = Effect.fn("ShoppingListRepository.create")(
    (weeklyPlanId: Option.Option<WeeklyPlanId>, items: readonly ShoppingListItem[]) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* checkPlan(weeklyPlanId)
            const encoded = yield* encodeItems(items)
            const rows = yield* sql<{ id: string }>`
                INSERT INTO shopping_lists (id, household_id, weekly_plan_id, items, version)
                VALUES (
                  gen_random_uuid(), ${scope.householdId}, ${Option.getOrNull(weeklyPlanId)},
                  ${JSON.stringify(encoded)}::jsonb, 0
                )
                RETURNING id
              `
            const id = ShoppingListId.make(rows[0]?.id ?? "")
            yield* recordCreate(listSql, id, { weeklyPlanId, items })
            return yield* Effect.orDie(read(id))
          })
        )
      )
  )

  const setItems = Effect.fn("ShoppingListRepository.setItems")(
    (id: ShoppingListId, expected: AggregateVersion, items: readonly ShoppingListItem[]) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* read(id)
            yield* updateState(listSql, id, expected, { weeklyPlanId: current.weeklyPlanId, items })
            return yield* Effect.orDie(read(id))
          })
        )
      )
  )

  const remove = Effect.fn("ShoppingListRepository.remove")((id: ShoppingListId, expected: AggregateVersion) =>
    run(sql.withTransaction(removeRow(listSql, id, expected)))
  )

  return ShoppingListRepository.of({ get, forPlan, latest, create, setItems, remove })
})

export const ShoppingListRepositoryLive = Layer.effect(ShoppingListRepository, makeShoppingListRepository)
