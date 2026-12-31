import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * What Telegram linking needs beyond the first schema: the display name the confirm page and
 * Profile show, the username kept with a link, and indexes. Each step only adds, so the previous
 * release keeps working while this one rolls out.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    ALTER TABLE telegram_link_tokens ADD COLUMN display_name text NOT NULL DEFAULT 'Telegram'
      CHECK (length(display_name) BETWEEN 1 AND 256)
  `
  yield* sql`
    ALTER TABLE telegram_links
      ADD COLUMN telegram_username text,
      ADD COLUMN display_name text NOT NULL DEFAULT 'Telegram' CHECK (length(display_name) BETWEEN 1 AND 256)
  `
  yield* sql`CREATE INDEX telegram_link_tokens_user_idx ON telegram_link_tokens (telegram_user_id)`
  yield* sql`CREATE INDEX telegram_links_member_idx ON telegram_links (member_id)`
})
