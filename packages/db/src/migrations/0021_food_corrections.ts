import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * `food_corrections` keeps a Household's own figures for a food, which a Member gave from an
 * ingredient's detail, one per food and Household. They count before the reference list and any
 * estimate, for that Household only. Additive only: the previous release neither reads nor writes
 * the table.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE food_corrections (
      household_id uuid NOT NULL REFERENCES households (id),
      key text NOT NULL CHECK (length(key) BETWEEN 1 AND 1200),
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
      figures jsonb NOT NULL,
      corrected_by uuid NOT NULL REFERENCES members (id),
      corrected_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (household_id, key)
    )
  `
})
