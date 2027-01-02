import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * How far each MealSlot's food has come, whether it was eaten and what of the Pantry is set aside
 * for it, and what is said of Pantry food made at home. Every slot from before is uncooked, not
 * eaten and holds nothing. Additive only: the previous release neither reads nor writes the columns,
 * and what it adds in the meantime takes the same defaults.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  // A null state is uncooked.
  yield* sql`
    ALTER TABLE meal_slots
      ADD COLUMN state jsonb CHECK (state IS NULL OR coalesce(state ->> '_tag', '') IN ('Prepped', 'Cooked')),
      ADD COLUMN eaten boolean NOT NULL DEFAULT false,
      ADD COLUMN reserved jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reserved) = 'array')
  `
  yield* sql`
    ALTER TABLE pantry_items
      ADD COLUMN home_made jsonb CHECK (home_made IS NULL OR jsonb_typeof(home_made) = 'object')
  `
})
