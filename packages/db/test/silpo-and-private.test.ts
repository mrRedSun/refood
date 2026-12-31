import { assert, describe, layer } from "@effect/vitest"
import {
  BodyProfile,
  HouseholdId,
  MemberId,
  SilpoConnectionId,
  SilpoConnectionStore,
  SilpoRefreshLock,
  StoredSilpoConnection
} from "@refood/domain"
import { Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { SqlClient } from "effect/sql"
import {
  HouseholdScope,
  PrivateDataRepository,
  PrivateDataRepositoryLive,
  SilpoConnectionStoreLive,
  SilpoRefreshLockLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const household = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01")
const olia = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b11")
const roman = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b12")
const connectionId = SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b21")

const stored = Schema.decodeUnknownSync(StoredSilpoConnection)({
  connection: {
    id: connectionId,
    memberId: olia,
    householdId: household,
    sharedWithHousehold: true,
    status: "Connected"
  },
  tokens: { keyId: "key-1", ciphertext: "c2VhbGVk" }
})

const body = Schema.decodeUnknownSync(BodyProfile)({
  sex: "female",
  ageYears: 30,
  weightKg: 60,
  heightCm: 165,
  activity: "moderate"
})

const asMember = (memberId: MemberId) =>
  Effect.provide(
    PrivateDataRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, { memberId, householdId: household })))
  )

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO households (id, name) VALUES (${household}, 'Home')`
  for (const [id, name] of [
    [olia, "Оля"],
    [roman, "Роман"]
  ] as const) {
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${id}, ${household}, ${`subject-${id}`}, ${name}, 'uk')
    `
  }
})

describe.skipIf(!hasTestDatabase)("SilpoConnectionStore, SilpoRefreshLock and PrivateDataRepository", () => {
  layer(
    Layer.mergeAll(SilpoConnectionStoreLive, SilpoRefreshLockLive({ lockTimeout: "300 ms" })).pipe(
      Layer.provideMerge(TestDatabase)
    )
  )((it) => {
    it.effect("set up a Household with two Members", () => seed)

    it.effect("store only ciphertext and its key id, and find it by Member", () =>
      Effect.gen(function* () {
        const store = yield* SilpoConnectionStore
        yield* store.create(stored)
        assert.deepStrictEqual(yield* store.sharedFor(household), Option.some(stored))
        assert.deepStrictEqual(yield* store.forMember(olia), Option.some(stored))
        assert.isTrue(Option.isNone(yield* store.forMember(roman)))
        const sql = yield* SqlClient.SqlClient
        const columns = yield* sql<{ column_name: string }>`
          SELECT column_name FROM information_schema.columns WHERE table_name = 'silpo_connections'
        `
        assert.isFalse(columns.some((column) => /token|secret/u.test(column.column_name)))
      })
    )

    it.effect("change the sharing setting without touching the tokens", () =>
      Effect.gen(function* () {
        const store = yield* SilpoConnectionStore
        yield* store.setShared(connectionId, false)
        assert.isTrue(Option.isNone(yield* store.sharedFor(household)))
        const after = yield* store.get(connectionId)
        assert.deepStrictEqual(
          Option.map(after, (value) => value.tokens),
          Option.some(stored.tokens)
        )
        yield* store.setShared(connectionId, true)
      })
    )

    it.effect("store the refreshed ciphertext before releasing the lock", () =>
      Effect.gen(function* () {
        const lock = yield* SilpoRefreshLock
        const store = yield* SilpoConnectionStore
        yield* lock.run(connectionId, Effect.succeed({ keyId: "key-2", ciphertext: "bmV3" }))
        const after = yield* store.get(connectionId)
        assert.deepStrictEqual(
          Option.map(after, (value) => value.tokens),
          Option.some({ keyId: "key-2", ciphertext: "bmV3" })
        )
      })
    )

    it.effect(
      "let only one process refresh at a time; the other waits and then gives up",
      () =>
        Effect.gen(function* () {
          const lock = yield* SilpoRefreshLock
          const first = yield* Effect.forkChild(
            lock.run(connectionId, Effect.as(Effect.sleep("1500 millis"), { keyId: "key-3", ciphertext: "Zmlyc3Q=" }))
          )
          // Wait, in real time, until the first refresh holds the advisory lock.
          const sql = yield* SqlClient.SqlClient
          let held = 0
          while (held === 0) {
            const rows = yield* sql<{
              held: number
            }>`SELECT count(*)::int AS held FROM pg_locks WHERE locktype = 'advisory'`
            held = rows[0]?.held ?? 0
          }
          const second = yield* Effect.flip(
            lock.run(connectionId, Effect.succeed({ keyId: "key-4", ciphertext: "c2Vjb25k" }))
          )
          assert.strictEqual(second._tag, "SilpoRefreshBusy")
          yield* TestClock.adjust("2 seconds")
          yield* Fiber.join(first)
        }),
      { timeout: 10_000 }
    )

    it.effect("hold the lock on a connection of its own, not one from the app's pool", () =>
      Effect.gen(function* () {
        const lock = yield* SilpoRefreshLock
        const sql = yield* SqlClient.SqlClient
        yield* lock.run(
          connectionId,
          Effect.gen(function* () {
            const rows = yield* sql<{ held: number }>`
              SELECT count(*)::int AS held FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
              WHERE l.locktype = 'advisory' AND a.application_name = 'refood-silpo-refresh'
            `
            assert.strictEqual(rows[0]?.held, 1)
            // Every pooled connection is still free for the repositories meanwhile.
            yield* Effect.all(
              Array.from({ length: 4 }, () => sql`SELECT pg_sleep(0.05)`),
              { concurrency: "unbounded" }
            )
            return { keyId: "key-6", ciphertext: "b3du" }
          }).pipe(Effect.orDie)
        )
        // Closing the connection starts its shutdown without waiting for it, so look for up to a second.
        const open = sql<{ open: number }>`
          SELECT count(*)::int AS open FROM pg_stat_activity WHERE application_name = 'refood-silpo-refresh'
        `.pipe(Effect.map((rows) => rows[0]?.open ?? 0))
        const left = yield* open.pipe(
          Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("50 millis"), times: 20 })
        )
        assert.strictEqual(left, 0)
      })
    )

    it.effect("report a connection that was removed while the refresh waited", () =>
      Effect.gen(function* () {
        const lock = yield* SilpoRefreshLock
        const error = yield* Effect.flip(
          lock.run(
            SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b99"),
            Effect.succeed({ keyId: "key-7", ciphertext: "eA==" })
          )
        )
        assert.strictEqual(error._tag, "SilpoConnectionGone")
      })
    )

    it.effect("allow one shared cart per Household and show it to nobody outside it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* SilpoConnectionStore
        const neighbours = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b02")
        const neighbour = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b13")
        yield* sql`INSERT INTO households (id, name) VALUES (${neighbours}, 'Next door')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${neighbour}, ${neighbours}, 'subject-neighbour', 'Сусід', 'uk')
        `
        const romans = Schema.decodeUnknownSync(StoredSilpoConnection)({
          connection: {
            id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b22",
            memberId: roman,
            householdId: household,
            sharedWithHousehold: true,
            status: "Connected"
          },
          tokens: { keyId: "key-1", ciphertext: "cm9tYW4=" }
        })
        const refused = yield* Effect.flip(store.create(romans))
        assert.strictEqual(refused._tag, "SilpoCartAlreadyShared")
        yield* store.create({ ...romans, connection: { ...romans.connection, sharedWithHousehold: false } })
        const alsoRefused = yield* Effect.flip(store.setShared(romans.connection.id, true))
        assert.strictEqual(alsoRefused._tag, "SilpoCartAlreadyShared")
        assert.isTrue(Option.isNone(yield* store.sharedFor(neighbours)))
        assert.isTrue(Option.isNone(yield* store.forMember(neighbour)))
        yield* store.remove(romans.connection.id)
      })
    )

    it.effect("report a refresh that never finished, instead of using a token Silpo may have rotated", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const lock = yield* SilpoRefreshLock
        yield* sql`UPDATE silpo_connections SET refresh_started_at = now() WHERE id = ${connectionId}`
        const error = yield* Effect.flip(lock.run(connectionId, Effect.succeed({ keyId: "key-5", ciphertext: "eA==" })))
        assert.strictEqual(error._tag, "SilpoRefreshInterrupted")
      })
    )

    it.effect("keep body data private to its own Member", () =>
      Effect.gen(function* () {
        const repository = PrivateDataRepository
        yield* Effect.gen(function* () {
          yield* (yield* repository).save({ body: Option.some(body), dailyKcalOverride: Option.none() })
        }).pipe(asMember(olia))
        const own = yield* Effect.gen(function* () {
          return yield* (yield* repository).get
        }).pipe(asMember(olia))
        assert.deepStrictEqual(own.body, Option.some(body))
        const other = yield* Effect.gen(function* () {
          return yield* (yield* repository).get
        }).pipe(asMember(roman))
        assert.isTrue(Option.isNone(other.body))
      })
    )
  })
})
