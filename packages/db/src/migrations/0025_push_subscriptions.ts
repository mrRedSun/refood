import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Where each signed-in browser is reached with a notification. A subscription hangs on its session,
 * which names the Member, so it ends with the session: on signing out, on leaving the Household, and
 * whoever else deletes a session, the previous release included. Additive only.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE push_subscriptions (
      session_hash text PRIMARY KEY REFERENCES member_sessions (token_hash) ON DELETE CASCADE,
      endpoint text NOT NULL UNIQUE CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 2048),
      p256dh text NOT NULL CHECK (length(p256dh) = 87),
      auth text NOT NULL CHECK (length(auth) = 22),
      locale text NOT NULL CHECK (locale IN ('en', 'uk')),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
})
