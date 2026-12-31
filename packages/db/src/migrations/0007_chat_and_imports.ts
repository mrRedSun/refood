import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * What live chat threads, persistent import jobs, and Silpo OAuth need beyond earlier migrations.
 * Forward-only and additive so the previous release keeps running while this migration rolls out.
 *
 * - `chat_messages.holds_imported` records whether a reply carried imported content so later turns
 *   that read it stay marked as untrusted.
 * - `chat_threads.conversation_key` lets Telegram chats keep a stable thread per chat/topic and
 *   start a fresh one on `/reset`.
 * - `import_jobs.draft` keeps what a finished job read until its Recipe is saved or the job is
 *   purged, so a job that waits for its servings survives a restart.
 * - `silpo_clients` keeps refood's client registration at each Silpo issuer.
 * - `silpo_auth_attempts` keeps authorizations in progress. Like `sign_in_attempts`, it holds only
 *   hashes: of the `state`, and of the token of the session that started the attempt.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS holds_imported boolean NOT NULL DEFAULT false`
  yield* sql`ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS conversation_key text`
  yield* sql`
    CREATE INDEX IF NOT EXISTS chat_threads_household_idx
    ON chat_threads (household_id, created_at DESC)
    WHERE deleted_at IS NULL
  `
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS chat_threads_member_conversation_idx
    ON chat_threads (member_id, conversation_key)
    WHERE conversation_key IS NOT NULL AND deleted_at IS NULL
  `
  yield* sql`ALTER TABLE import_jobs ADD COLUMN IF NOT EXISTS draft jsonb`
  yield* sql`
    CREATE TABLE IF NOT EXISTS silpo_clients (
      issuer text PRIMARY KEY,
      client_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`
    CREATE TABLE IF NOT EXISTS silpo_auth_attempts (
      state_hash text PRIMARY KEY,
      session_hash text NOT NULL,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      household_id uuid NOT NULL REFERENCES households (id),
      issuer text NOT NULL,
      client_id text NOT NULL,
      code_verifier text NOT NULL CHECK (length(code_verifier) BETWEEN 43 AND 128),
      return_to text NOT NULL CHECK (left(return_to, 1) = '/' AND left(return_to, 2) <> '//'),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    )
  `
  yield* sql`CREATE INDEX IF NOT EXISTS silpo_auth_attempts_expires_idx ON silpo_auth_attempts (expires_at)`
})
