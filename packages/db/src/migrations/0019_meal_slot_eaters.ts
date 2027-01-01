import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Who each MealSlot is for. Null is everyone in the Household, whoever joins later included, so
 * every slot from before stays for everyone and counts as it did. Otherwise it names at least one
 * Member, each once; `PlanRepository` checks that they are live Members of the plan's Household.
 * Additive only: the previous release neither reads nor writes the column, and what it adds in the
 * meantime is for everyone.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    ALTER TABLE meal_slots ADD COLUMN eaten_by uuid[]
      CHECK (eaten_by IS NULL OR (cardinality(eaten_by) >= 1 AND array_position(eaten_by, NULL) IS NULL))
  `
})
