import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * KitchenNotes are listed in the order they were written, and a plan's newest ShoppingList is the
 * one shown, so both rows record when they were made.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE kitchen_notes ADD COLUMN created_at timestamptz NOT NULL DEFAULT now()`
  yield* sql`ALTER TABLE shopping_lists ADD COLUMN created_at timestamptz NOT NULL DEFAULT now()`
})
