import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * What the app's settings chose for the chef: one row for the whole instance, or none while the
 * server's environment decides. A null model keeps the server's.
 * Additive only: the previous release neither reads nor writes the table.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE chef_model (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      model text CHECK (model IN ('claude-sonnet-5-6', 'claude-opus-5-6')),
      effort text NOT NULL CHECK (effort IN ('low', 'medium', 'high', 'xhigh'))
    )
  `
})
