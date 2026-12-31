import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The MCP authorization server: registered clients, pending authorization requests, grants, codes,
 * tokens and personal tokens. Every secret is stored as its SHA-256. Scopes are stored space
 * separated, as OAuth writes them. 0003 is taken by the plans and notes repositories.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE mcp_clients (
      client_id text PRIMARY KEY,
      client_name text NOT NULL,
      redirect_uris text NOT NULL,
      created_at timestamptz NOT NULL,
      expires_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE mcp_authorization_requests (
      request_hash text PRIMARY KEY,
      client_id text NOT NULL,
      client_name text NOT NULL,
      redirect_uri text NOT NULL,
      state text,
      code_challenge text NOT NULL,
      scopes text NOT NULL,
      resource text NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE mcp_grants (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      client_id text NOT NULL,
      client_name text NOT NULL,
      scopes text NOT NULL,
      resource text NOT NULL,
      created_at timestamptz NOT NULL,
      revoked_at timestamptz
    )
  `
  yield* sql`CREATE INDEX mcp_grants_member_idx ON mcp_grants (member_id)`
  yield* sql`
    CREATE TABLE mcp_codes (
      code_hash text PRIMARY KEY,
      grant_id uuid NOT NULL REFERENCES mcp_grants (id) ON DELETE CASCADE,
      redirect_uri text NOT NULL,
      code_challenge text NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE mcp_tokens (
      token_hash text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
      grant_id uuid NOT NULL REFERENCES mcp_grants (id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `
  yield* sql`CREATE INDEX mcp_tokens_grant_idx ON mcp_tokens (grant_id)`
  yield* sql`
    CREATE TABLE personal_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      token_hash text NOT NULL UNIQUE,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      scopes text NOT NULL,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
      revoked_at timestamptz
    )
  `
  yield* sql`CREATE INDEX personal_tokens_member_idx ON personal_tokens (member_id)`
})
