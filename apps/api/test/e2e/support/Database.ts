import { PgClient } from "@effect/sql-pg"
import { Effect, Random, Redacted } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The end-to-end suite runs against a real Postgres, like packages/db's integration tests.
 * `REFOOD_TEST_DATABASE_URL` points at a server where the user may create databases; CI starts one
 * as a service, and docs/testing.md says how to run one locally. Without it the suite is skipped.
 */
export const testDatabaseUrl = process.env["REFOOD_TEST_DATABASE_URL"] ?? ""

export const hasTestDatabase = testDatabaseUrl !== ""

/** A client of its own on a database, for what the app cannot show once it has stopped. */
export const databaseClient = (url: string) => PgClient.layer({ url: Redacted.make(url), maxConnections: 1 })

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(databaseClient(testDatabaseUrl)), Effect.orDie)

/**
 * The URL of a new, empty database, dropped when the scope closes. The app migrates it itself as
 * it starts, as it would a new deployment.
 */
export const freshDatabase = Effect.gen(function* () {
  const suffix = yield* Random.nextIntBetween(0, 2_000_000_000)
  const name = `refood_e2e_${process.pid.toString()}_${suffix.toString()}`
  yield* Effect.acquireRelease(admin(`CREATE DATABASE ${name}`), () =>
    admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  )
  const url = new URL(testDatabaseUrl)
  url.pathname = `/${name}`
  return url.toString()
})
