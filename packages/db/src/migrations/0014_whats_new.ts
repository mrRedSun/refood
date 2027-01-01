import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * How far each Member has read the list of what changed, and whether to tell them. Additive only, so
 * the previous release keeps running while this migration rolls out.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  // The Members who are here as the column is added read true; those who join later, false.
  yield* sql`
    ALTER TABLE members
      ADD COLUMN whats_new_seen text CHECK (length(whats_new_seen) <= 80),
      ADD COLUMN tell_whats_new boolean NOT NULL DEFAULT true,
      ADD COLUMN predates_whats_new boolean NOT NULL DEFAULT true
  `
  yield* sql`ALTER TABLE members ALTER COLUMN predates_whats_new SET DEFAULT false`
})
