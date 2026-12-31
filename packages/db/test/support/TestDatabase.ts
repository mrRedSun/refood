import { PgClient } from "@effect/sql-pg"
import { Effect, Layer, Random, Redacted } from "effect"
import { SqlClient } from "effect/sql"
import { DatabaseUrl, migrate } from "../../src/index.ts"

/**
 * Integration tests run against a real Postgres. `REFOOD_TEST_DATABASE_URL` points at a server
 * where the user may create databases; CI starts one as a service, and packages/db/README.md says
 * how to run one locally. Without it these tests are skipped, so `pnpm check` still runs anywhere.
 */
export const testDatabaseUrl = process.env["REFOOD_TEST_DATABASE_URL"] ?? ""

export const hasTestDatabase = testDatabaseUrl !== ""

const withDatabase = (url: string, name: string): string => {
  const parsed = new URL(url)
  parsed.pathname = `/${name}`
  return parsed.toString()
}

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(testDatabaseUrl), maxConnections: 1 })), Effect.orDie)

/**
 * A fresh, migrated database for one test file, dropped afterwards. Each file gets its own, so
 * files can run in parallel.
 */
export const TestDatabase = Layer.unwrap(
  Effect.gen(function* () {
    const suffix = yield* Random.nextIntBetween(0, 2_000_000_000)
    const name = `refood_test_${process.pid.toString()}_${suffix.toString()}`
    yield* Effect.acquireRelease(admin(`CREATE DATABASE ${name}`), () =>
      admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    )
    const url = Redacted.make(withDatabase(testDatabaseUrl, name))
    return Layer.effectDiscard(Effect.orDie(migrate)).pipe(
      Layer.provideMerge(PgClient.layer({ url, maxConnections: 4 })),
      Layer.merge(Layer.succeed(DatabaseUrl, url))
    )
  })
)
