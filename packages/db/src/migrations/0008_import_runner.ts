import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Which process runs an ImportJob. `apps/api` and `apps/bot` share the table, and each ends only the
 * jobs it left running itself. Rows written by the previous release are the api's.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    ALTER TABLE import_jobs
    ADD COLUMN runner text NOT NULL DEFAULT 'api' CHECK (runner IN ('api', 'bot'))
  `
})
