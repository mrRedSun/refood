import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The structured cards of a chat, and the translated description of a Recipe. Forward-only and
 * additive so the previous release keeps running while this migration rolls out.
 *
 * - `chat_cards` keeps each card under its id. `position` is the message it belongs to, none while
 *   that reply is still being written. `saved_recipe_id` is the Recipe a suggestion was saved as,
 *   with the AgentCheckpoint that undoes the save.
 * - `recipe_translations` also caches the `details` field.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE chat_cards (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES chat_threads (id) ON DELETE CASCADE,
      position integer,
      ordinal integer NOT NULL DEFAULT 0,
      card jsonb NOT NULL,
      saved_recipe_id uuid REFERENCES recipes (id),
      saved_checkpoint_id uuid REFERENCES agent_checkpoints (id),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE INDEX chat_cards_thread_idx ON chat_cards (thread_id, position, ordinal)`
  yield* sql`ALTER TABLE recipe_translations DROP CONSTRAINT recipe_translations_field_check`
  yield* sql`
    ALTER TABLE recipe_translations ADD CONSTRAINT recipe_translations_field_check
    CHECK (field IN ('title', 'details', 'ingredients', 'steps'))
  `
})
