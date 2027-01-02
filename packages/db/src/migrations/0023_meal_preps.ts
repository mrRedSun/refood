import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * MealPreps and their revisions. `progress` is how far the cook is through the steps; it changes
 * without a new version, since it is no part of what undo brings back. Additive, except that
 * checkpoint entries may now name a MealPrep.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE meal_preps (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      cook_on date NOT NULL,
      current_revision_id uuid NOT NULL,
      finished jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(finished) = 'array'),
      progress jsonb NOT NULL DEFAULT '{"done": [], "timers": []}' CHECK (jsonb_typeof(progress) = 'object'),
      archived_at timestamptz,
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )
  `
  yield* sql`CREATE INDEX meal_preps_household_idx ON meal_preps (household_id, cook_on) WHERE deleted_at IS NULL`
  yield* sql`
    CREATE TABLE meal_prep_revisions (
      id uuid PRIMARY KEY,
      meal_prep_id uuid NOT NULL REFERENCES meal_preps (id) DEFERRABLE INITIALLY DEFERRED,
      number integer NOT NULL CHECK (number >= 1),
      content jsonb CHECK (content IS NULL OR jsonb_typeof(content) = 'object'),
      -- The meals it was written for, as the plan had them then.
      covers jsonb CHECK (covers IS NULL OR jsonb_typeof(covers) = 'array'),
      author_id uuid NOT NULL REFERENCES members (id),
      origin text NOT NULL CHECK (origin IN ('member', 'chef', 'outside')),
      created_at timestamptz NOT NULL DEFAULT now(),
      purged_at timestamptz,
      UNIQUE (meal_prep_id, number),
      CHECK ((content IS NULL) = (purged_at IS NOT NULL)),
      CHECK ((covers IS NULL) = (purged_at IS NOT NULL))
    )
  `
  yield* sql`
    ALTER TABLE meal_preps ADD CONSTRAINT meal_preps_current_revision_fk
      FOREIGN KEY (current_revision_id) REFERENCES meal_prep_revisions (id) DEFERRABLE INITIALLY DEFERRED
  `
  // Append-only like a Recipe's: only the purge after the undo window clears what a revision says.
  yield* sql`
    CREATE FUNCTION meal_prep_revisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' AND OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL
         AND NEW.content IS NULL AND NEW.covers IS NULL
         AND (NEW.id, NEW.meal_prep_id, NEW.number, NEW.author_id, NEW.origin, NEW.created_at)
           = (OLD.id, OLD.meal_prep_id, OLD.number, OLD.author_id, OLD.origin, OLD.created_at) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'meal_prep_revisions are append-only';
    END
    $$
  `
  yield* sql`
    CREATE TRIGGER meal_prep_revisions_append_only BEFORE UPDATE OR DELETE ON meal_prep_revisions
      FOR EACH ROW EXECUTE FUNCTION meal_prep_revisions_append_only()
  `
  yield* sql`ALTER TABLE checkpoint_entries DROP CONSTRAINT checkpoint_entries_kind_check`
  yield* sql`
    ALTER TABLE checkpoint_entries ADD CONSTRAINT checkpoint_entries_kind_check
      CHECK (kind IN (
        'Recipe', 'WeeklyPlan', 'MealSlot', 'ShoppingList', 'KitchenNote', 'Household', 'PantryItem', 'MealPrep'
      ))
  `
})
