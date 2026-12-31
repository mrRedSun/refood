import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Members' profile pictures: which stored file is each Member's current one. Additive only, so the
 * previous release keeps running while this migration rolls out. The row goes with its Member.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE member_avatars (
      member_id uuid PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE,
      avatar_id uuid NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
})
