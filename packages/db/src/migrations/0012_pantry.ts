import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The Pantry. An item's stock is an amount (`quantity` and `unit`) or a staple's `level`, never
 * both. No unique index on the name: an undo may leave two items of one name. Additive, except
 * that checkpoint entries may now name a PantryItem.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE pantry_items (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      name text CHECK (length(name) BETWEEN 1 AND 200),
      place text NOT NULL CHECK (place IN ('fridge', 'freezer', 'pantry', 'spices')),
      quantity double precision,
      unit text,
      level text,
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      -- The wall clock, so items made in one transaction keep their order.
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      deleted_at timestamptz,
      purged_at timestamptz,
      -- Every part names its nulls: a check that comes out unknown passes.
      CHECK (
        (level IS NULL AND quantity IS NOT NULL AND unit IS NOT NULL
          AND quantity >= 0.001 AND quantity <= 1000000 AND unit IN ('g', 'ml', 'piece'))
        OR (quantity IS NULL AND unit IS NULL AND level IS NOT NULL AND level IN ('onHand', 'low', 'out'))
      ),
      CHECK ((name IS NULL) = (purged_at IS NOT NULL)),
      CHECK (purged_at IS NULL OR deleted_at IS NOT NULL)
    )
  `
  yield* sql`CREATE INDEX pantry_items_household_idx ON pantry_items (household_id) WHERE deleted_at IS NULL`
  yield* sql`ALTER TABLE checkpoint_entries DROP CONSTRAINT checkpoint_entries_kind_check`
  yield* sql`
    ALTER TABLE checkpoint_entries ADD CONSTRAINT checkpoint_entries_kind_check
      CHECK (kind IN ('Recipe', 'WeeklyPlan', 'MealSlot', 'ShoppingList', 'KitchenNote', 'Household', 'PantryItem'))
  `
})
