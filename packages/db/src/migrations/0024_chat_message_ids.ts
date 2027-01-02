import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The name a Member's message got from the client that sent it, so that a message sent again after a
 * lost connection is never stored twice. Messages kept before this, and the chef's replies, have none.
 * Additive only: the previous release neither reads nor writes the column.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`ALTER TABLE chat_messages ADD COLUMN message_id uuid CHECK (message_id IS NULL OR author = 'member')`
  yield* sql`CREATE UNIQUE INDEX chat_messages_message_id ON chat_messages (thread_id, message_id)`
})
