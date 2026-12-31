import {
  AggregateVersion,
  type AlreadyInHousehold,
  FoodConstraints,
  Household,
  HouseholdId,
  HouseholdTarget,
  type HouseholdView,
  Locale,
  MemberId,
  MemberProfile,
  type RevisionConflict,
  Theme
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { lockMemberWithoutHousehold } from "./MemberLock.ts"
import { type ChangeContext, HouseholdScope } from "./Scope.ts"

const HouseholdRow = Schema.Struct({ id: HouseholdId, name: Schema.String, version: AggregateVersion })

const ProfileRow = Schema.Struct({
  id: MemberId,
  household_id: HouseholdId,
  display_name: Schema.String,
  locale: Locale,
  theme: Theme,
  food: Schema.Unknown,
  daily_kcal_target: Schema.NullOr(Schema.NumberFromString)
})

const decodeHousehold = Schema.decodeUnknownEffect(Household)
const decodeProfile = Schema.decodeUnknownEffect(MemberProfile)
const encodeFood = Schema.encodeUnknownEffect(FoodConstraints)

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
 * Households and their Members, as the Household sees them. Profiles come from `members` alone, so
 * no read here can reach `member_private`. Every method that acts on the caller's Household takes
 * its `HouseholdScope` per call, so one layer serves every request.
 */
export class HouseholdRepository extends Context.Service<
  HouseholdRepository,
  {
    /** Creates a Household with the Member as its first Member. A Member in a Household cannot create another. */
    readonly create: (memberId: MemberId, name: string) => Effect.Effect<HouseholdView, AlreadyInHousehold>
    /** The caller's Household and its Members, ordered by when they joined refood. */
    readonly current: Effect.Effect<HouseholdView, never, HouseholdScope>
    readonly get: Effect.Effect<Household, never, HouseholdScope>
    readonly rename: (
      expected: AggregateVersion,
      name: string
    ) => Effect.Effect<Household, NotFound | RevisionConflict, ChangeContext | HouseholdScope>
    /** The goals the Household set for its meals. */
    readonly targets: Effect.Effect<readonly HouseholdTarget[], never, HouseholdScope>
  }
>()("@refood/db/HouseholdRepository") {}

/** Reads a Household and its current Members. Runs inside the caller's transaction, if any. */
const readView = Effect.fnUntraced(function* (householdId: HouseholdId) {
  const sql = yield* SqlClient.SqlClient
  const households = yield* Schema.decodeUnknownEffect(Schema.Array(HouseholdRow))(
    yield* sql`SELECT id, name, version FROM households WHERE id = ${householdId} AND deleted_at IS NULL`
  )
  const row = yield* Effect.fromOption(Option.fromNullishOr(households[0]))
  const household = yield* decodeHousehold({ id: row.id, name: row.name, version: row.version })
  const rows = yield* Schema.decodeUnknownEffect(Schema.Array(ProfileRow))(
    yield* sql`
      SELECT id, household_id, display_name, locale, theme, food, daily_kcal_target FROM members
      WHERE household_id = ${householdId} AND left_at IS NULL
      ORDER BY created_at, id
    `
  )
  const members = yield* Effect.forEach(rows, (profile) =>
    Effect.gen(function* () {
      const food = yield* Schema.decodeUnknownEffect(FoodConstraints)(profile.food)
      return yield* decodeProfile({
        id: profile.id,
        householdId: profile.household_id,
        displayName: profile.display_name,
        locale: profile.locale,
        theme: profile.theme,
        food: yield* encodeFood(food),
        dailyKcalTarget: profile.daily_kcal_target
      })
    })
  )
  return { household, members }
})

export const HouseholdRepositoryLive = Layer.effect(
  HouseholdRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const create = Effect.fn("HouseholdRepository.create")((memberId: MemberId, name: string) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            yield* lockMemberWithoutHousehold(memberId)
            const ids = yield* sql<{ id: string }>`
              INSERT INTO households (id, name) VALUES (gen_random_uuid(), ${name}) RETURNING id
            `
            const householdId = yield* Schema.decodeUnknownEffect(HouseholdId)(ids[0]?.id)
            yield* sql`UPDATE members SET household_id = ${householdId} WHERE id = ${memberId}`
            return yield* readView(householdId)
          })
        )
        .pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die, NoSuchElementError: Effect.die })
        )
    )

    const current = Effect.gen(function* () {
      const scope = yield* HouseholdScope
      return yield* readView(scope.householdId).pipe(Effect.provideService(SqlClient.SqlClient, sql))
    }).pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die, NoSuchElementError: Effect.die }),
      Effect.withSpan("HouseholdRepository.current")
    )

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
        Effect.provideService(SqlClient.SqlClient, sql)
      )

    const read = Effect.gen(function* () {
      const scope = yield* HouseholdScope
      const rows = yield* sql`
        SELECT id, name, version FROM households WHERE id = ${scope.householdId} AND deleted_at IS NULL
      `
      const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new NotFound({ kind: "Household" }))
      return yield* Schema.decodeUnknownEffect(Household)(row)
    })

    // The scope comes from an authenticated Member, whose Household exists.
    const get = Effect.orDie(read).pipe(Effect.withSpan("HouseholdRepository.get"))

    const rename = Effect.fn("HouseholdRepository.rename")((expected: AggregateVersion, name: string) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const scope = yield* HouseholdScope
            const state = yield* Schema.decodeUnknownEffect(HouseholdState)({ name })
            yield* updateState(householdSql, scope.householdId, expected, state)
            return yield* Effect.orDie(read)
          })
        )
        .pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die })
        )
    )

    const targets = run(
      Effect.gen(function* () {
        const scope = yield* HouseholdScope
        const rows = yield* sql<{ target: unknown }>`
          SELECT target FROM household_targets
          WHERE household_id = ${scope.householdId} AND deleted_at IS NULL
          ORDER BY id
        `
        return yield* Schema.decodeUnknownEffect(Schema.Array(HouseholdTarget))(rows.map((row) => row.target))
      })
    ).pipe(Effect.withSpan("HouseholdRepository.targets"))

    return HouseholdRepository.of({ create, current, get, rename, targets })
  })
)
