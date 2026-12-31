import { AggregateVersion, Household, type RevisionConflict } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { type ChangeContext, HouseholdScope } from "./Scope.ts"

/** What a Household's checkpoint entries store: its name. */
const HouseholdState = Schema.Struct({ name: Household.fields.name })
type HouseholdState = typeof HouseholdState.Type

const householdSql: AggregateSql<HouseholdState, SqlClient.SqlClient | HouseholdScope> = {
  kind: "Household",
  state: HouseholdState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM households
      WHERE id = ${id} AND id = ${scope.householdId}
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
    const rows = yield* sql<{ name: string }>`
      SELECT name FROM households WHERE id = ${id} AND id = ${scope.householdId}
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({ name: row.name }))
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    yield* sql`
      UPDATE households SET name = ${state.name}, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a Household. */
export const restoreHousehold = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(householdSql, id, before, basedOn)

/**
 * The caller's own Household. Creating one and changing who belongs to it are part of signing up
 * and invites, which live in `apps/api`; here it can only be read and renamed.
 */
export class HouseholdRepository extends Context.Service<
  HouseholdRepository,
  {
    readonly get: Effect.Effect<Household>
    readonly rename: (
      expected: AggregateVersion,
      name: string
    ) => Effect.Effect<Household, NotFound | RevisionConflict, ChangeContext>
  }
>()("@refood/db/HouseholdRepository") {}

export const HouseholdRepositoryLive = Layer.effect(
  HouseholdRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
        Effect.provideService(HouseholdScope, scope),
        Effect.provideService(SqlClient.SqlClient, sql)
      )

    const read = Effect.gen(function* () {
      const rows = yield* sql`
        SELECT id, name, version FROM households WHERE id = ${scope.householdId} AND deleted_at IS NULL
      `
      const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new NotFound({ kind: "Household" }))
      return yield* Schema.decodeUnknownEffect(Household)(row)
    })

    // The scope comes from an authenticated Member, whose Household exists.
    const get = run(Effect.orDie(read)).pipe(Effect.withSpan("HouseholdRepository.get"))

    const rename = Effect.fn("HouseholdRepository.rename")((expected: AggregateVersion, name: string) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const state = yield* Schema.decodeUnknownEffect(HouseholdState)({ name })
            yield* updateState(householdSql, scope.householdId, expected, state)
            return yield* Effect.orDie(read)
          })
        )
      )
    )

    return HouseholdRepository.of({ get, rename })
  })
)
