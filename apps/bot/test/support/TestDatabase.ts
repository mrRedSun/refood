import { PgClient } from "@effect/sql-pg"
import { migrate } from "@refood/db"
import { Effect, Random, Redacted } from "effect"
import { SqlClient } from "effect/sql"

// The bot's counterpart of packages/db's test harness, which a package may not import by path.

const testDatabaseUrl = process.env["REFOOD_TEST_DATABASE_URL"] ?? ""

export const hasTestDatabase = testDatabaseUrl !== ""

const at = (url: string) => PgClient.layer({ url: Redacted.make(url), maxConnections: 1 })

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(at(testDatabaseUrl)), Effect.orDie)

/** The URL of a fresh database, migrated as the api leaves it, and dropped when the scope closes. */
export const freshDatabase = Effect.gen(function* () {
  const suffix = yield* Random.nextIntBetween(0, 2_000_000_000)
  const name = `refood_bot_test_${process.pid.toString()}_${suffix.toString()}`
  yield* Effect.acquireRelease(admin(`CREATE DATABASE ${name}`), () =>
    admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  )
  const url = new URL(testDatabaseUrl)
  url.pathname = `/${name}`
  yield* migrate.pipe(Effect.provide(at(url.toString())), Effect.orDie)
  return url.toString()
})
