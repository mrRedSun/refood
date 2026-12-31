import { PgClient } from "@effect/sql-pg"
import { migrate } from "@refood/db"
import { Effect, Layer, Random, Redacted } from "effect"
import { SqlClient } from "effect/sql"

// The api's counterpart of packages/db's test harness, which a package may not import by path.

const testDatabaseUrl = process.env["REFOOD_TEST_DATABASE_URL"] ?? ""

export const hasTestDatabase = testDatabaseUrl !== ""

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(testDatabaseUrl), maxConnections: 1 })), Effect.orDie)

/** A fresh, migrated database for one test file, dropped afterwards. */
export const TestDatabase = Layer.unwrap(
  Effect.gen(function* () {
    const suffix = yield* Random.nextIntBetween(0, 2_000_000_000)
    const name = `refood_api_test_${process.pid.toString()}_${suffix.toString()}`
    yield* Effect.acquireRelease(admin(`CREATE DATABASE ${name}`), () =>
      admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    )
    const url = new URL(testDatabaseUrl)
    url.pathname = `/${name}`
    return Layer.effectDiscard(Effect.orDie(migrate)).pipe(
      Layer.provideMerge(PgClient.layer({ url: Redacted.make(url.toString()), maxConnections: 4 }))
    )
  })
)
