import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The photos of chat messages. Additive only, so the previous release keeps running while this
 * migration rolls out. A photo is uploaded first, with no message, and the turn that sends it gives
 * it `thread_id` and `position`. A row that goes, with its thread, Member or Household, leaves a
 * file the sweep deletes.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE chat_photos (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      thread_id uuid REFERENCES chat_threads (id) ON DELETE CASCADE,
      position integer,
      ordinal integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chat_photos_sent_check CHECK ((thread_id IS NULL) = (position IS NULL))
    )
  `
  yield* sql`CREATE INDEX chat_photos_thread_idx ON chat_photos (thread_id, position, ordinal)`
  yield* sql`CREATE INDEX chat_photos_unsent_idx ON chat_photos (member_id) WHERE thread_id IS NULL`
})
