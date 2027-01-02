import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * When cooking timers end, so that the api can tell of it, also after a restart. Additive only.
 *
 * - A browser's own timers hang on its session, as its push subscription does, so they end with it.
 *   `timer_reports` holds the newest report of each place in the browser, which an older one never
 *   replaces. `ends_at` is the browser's time and only names the end; `due_at` is the server's.
 * - A MealPrep's timers are in its progress, which alone says whether one still runs. Here is only
 *   who set that end, and whether it was told.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE timer_reports (
      session_hash text NOT NULL REFERENCES member_sessions (token_hash) ON DELETE CASCADE,
      source text NOT NULL,
      revision bigint NOT NULL CHECK (revision > 0),
      reported_at timestamptz NOT NULL,
      PRIMARY KEY (session_hash, source)
    )
  `
  yield* sql`
    CREATE TABLE browser_timers (
      session_hash text NOT NULL,
      source text NOT NULL,
      key text NOT NULL,
      ends_at timestamptz NOT NULL,
      due_at timestamptz NOT NULL,
      cue text NOT NULL,
      dish text NOT NULL,
      path text NOT NULL CHECK (path LIKE '/%'),
      told_at timestamptz,
      PRIMARY KEY (session_hash, source, key, ends_at),
      FOREIGN KEY (session_hash, source) REFERENCES timer_reports (session_hash, source) ON DELETE CASCADE
    )
  `
  yield* sql`CREATE INDEX browser_timers_due_idx ON browser_timers (due_at) WHERE told_at IS NULL`
  yield* sql`
    CREATE TABLE meal_prep_timers (
      meal_prep_id uuid NOT NULL REFERENCES meal_preps (id) ON DELETE CASCADE,
      ends_at timestamptz NOT NULL,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      told_at timestamptz,
      PRIMARY KEY (meal_prep_id, ends_at)
    )
  `
  yield* sql`CREATE INDEX meal_prep_timers_due_idx ON meal_prep_timers (ends_at) WHERE told_at IS NULL`
})
