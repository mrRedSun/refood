import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Where each RecipeRevision's words came from. Additive only, so the previous release keeps running
 * while this migration rolls out: what it writes in the meantime has no origin, and counts as
 * outside.
 *
 * A revision from before has none either, unless the stored history shows where it came from.
 * A Recipe that no import made and whose only checkpoints are its save from a chat card was written
 * by the chef, when the reply that showed the card held nothing from outside. Nothing kept proves
 * that a Member wrote one: an ImportJob is deleted 7 days after it started, and with it the trace
 * that its Recipe was imported.
 *
 * Every other one stays outside. Revisions stay append-only: filling the new column is the one
 * change this migration makes to kept rows, and a purge may not change an origin either.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    ALTER TABLE recipe_revisions ADD COLUMN origin text CHECK (origin IN ('member', 'chef', 'outside'))
  `
  yield* sql`
    CREATE OR REPLACE FUNCTION recipe_revisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'recipe_revisions are append-only';
      END IF;
      IF OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.content IS NULL
         AND NEW.macro_override IS NULL AND NEW.image IS NULL
         AND (NEW.id, NEW.recipe_id, NEW.number, NEW.author_id, NEW.created_at)
           = (OLD.id, OLD.recipe_id, OLD.number, OLD.author_id, OLD.created_at)
         AND NEW.origin IS NOT DISTINCT FROM OLD.origin THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'recipe_revisions are append-only';
    END
    $$
  `
  yield* sql`ALTER TABLE recipe_revisions DISABLE TRIGGER recipe_revisions_append_only`
  yield* sql`
    UPDATE recipe_revisions v SET origin = 'chef'
    WHERE v.origin IS NULL
      AND NOT EXISTS (SELECT 1 FROM import_jobs j WHERE j.recipe_id = v.recipe_id)
      AND EXISTS (SELECT 1 FROM chat_cards c WHERE c.saved_recipe_id = v.recipe_id)
      AND NOT EXISTS (
        SELECT 1 FROM checkpoint_entries e
        WHERE e.kind = 'Recipe' AND e.aggregate_id = v.recipe_id
          AND NOT EXISTS (
            SELECT 1 FROM chat_cards c
            JOIN chat_messages m ON m.thread_id = c.thread_id AND m.position = c.position
            WHERE c.saved_recipe_id = v.recipe_id AND c.saved_checkpoint_id = e.checkpoint_id
              AND m.author = 'agent' AND NOT m.holds_imported
          )
      )
  `
  yield* sql`ALTER TABLE recipe_revisions ENABLE TRIGGER recipe_revisions_append_only`
})
