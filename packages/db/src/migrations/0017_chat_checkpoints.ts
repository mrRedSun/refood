import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The AgentCheckpoints a chat's messages hold, so Undo survives a reload. Additive only, so the
 * previous release keeps running while this migration rolls out.
 *
 * - `chat_messages.checkpoint_id` is the checkpoint of the turn whose reply the message is.
 * - `chat_cards.applied_checkpoint_id` is the checkpoint of the call a tapped proposal ran.
 *
 * A suggestion's save already keeps its own in `chat_cards.saved_checkpoint_id`. Messages kept
 * before this have none, and show no Undo, as before.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`ALTER TABLE chat_messages ADD COLUMN checkpoint_id uuid REFERENCES agent_checkpoints (id)`
  yield* sql`ALTER TABLE chat_cards ADD COLUMN applied_checkpoint_id uuid REFERENCES agent_checkpoints (id)`
})
