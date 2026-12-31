import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * What sign-in and Household invites need beyond the first schema. Each step only adds or
 * relaxes, so the previous release keeps working while this one rolls out.
 *
 * - A Member exists from their first sign-in and has no Household until they create one or accept
 *   an invite, so `members.household_id` may be null.
 * - An invite gets an id, so a Member of its Household can list and revoke it without the token.
 * - A sign-in in progress keeps its `state`, `nonce` and PKCE verifier server-side, keyed by the
 *   hash of a value held in the browser's cookie, until the callback takes it once.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`ALTER TABLE members ALTER COLUMN household_id DROP NOT NULL`
  yield* sql`ALTER TABLE household_invites ADD COLUMN id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`
  yield* sql`
    ALTER TABLE household_invites ADD CONSTRAINT household_invites_expiry_check CHECK (expires_at > created_at)
  `
  yield* sql`CREATE INDEX household_invites_household_idx ON household_invites (household_id)`
  yield* sql`CREATE INDEX member_sessions_member_idx ON member_sessions (member_id)`
  yield* sql`
    CREATE TABLE sign_in_attempts (
      browser_hash text PRIMARY KEY,
      state text NOT NULL CHECK (length(state) >= 32),
      nonce text NOT NULL CHECK (length(nonce) >= 32),
      code_verifier text NOT NULL CHECK (length(code_verifier) BETWEEN 43 AND 128),
      return_to text NOT NULL CHECK (left(return_to, 1) = '/' AND left(return_to, 2) <> '//'),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    )
  `
})
