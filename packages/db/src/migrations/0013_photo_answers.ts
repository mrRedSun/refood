import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * `photo_source_answers` keeps what a photo source answered for as long as its terms ask, for every
 * process and across restarts. Additive only, so the previous release keeps running while it rolls
 * out. A request is kept as its digest, so no search words are stored with it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE photo_source_answers (
      request text PRIMARY KEY,
      answer text NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `
  yield* sql`CREATE INDEX photo_source_answers_expiry_idx ON photo_source_answers (expires_at)`
})
