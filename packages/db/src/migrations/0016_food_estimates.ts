import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * `food_estimates` keeps what the model estimated of foods the reference list does not know, once
 * per food and for every Household, and `food_estimate_asks` how many foods were asked each day.
 * Additive only.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE food_estimates (
      key text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 1200),
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
      -- The figures, or none while every answer so far was refused.
      figures jsonb,
      refused integer NOT NULL DEFAULT 0 CHECK (refused >= 0),
      -- When to ask again; none once answered or given up.
      next_try_at timestamptz,
      -- When a Recipe or a chat card last held the food, so what nothing uses is forgotten.
      used_at timestamptz NOT NULL DEFAULT now(),
      CHECK (figures IS NULL OR next_try_at IS NULL)
    )
  `
  yield* sql`
    CREATE TABLE food_estimate_asks (
      day date PRIMARY KEY,
      asked integer NOT NULL CHECK (asked >= 0)
    )
  `
})
