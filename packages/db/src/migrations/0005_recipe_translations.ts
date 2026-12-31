import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The translation cache (docs/ARCHITECTURE.md, "Two languages"). One row holds one field of one
 * RecipeRevision in one locale, from one translator version, so a reader who needs only the title
 * pays for the title alone, and a new translator version simply misses. Only adds, so the previous
 * release keeps working while this one rolls out.
 *
 * A translation is a copy of the revision's content, so it leaves with it: the purge that clears a
 * revision's content after the undo window deletes its translations in the same statement.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE recipe_translations (
      revision_id uuid NOT NULL REFERENCES recipe_revisions (id),
      locale text NOT NULL CHECK (locale IN ('en', 'uk')),
      translator_version text NOT NULL CHECK (length(translator_version) BETWEEN 1 AND 200),
      field text NOT NULL CHECK (field IN ('title', 'ingredients', 'steps')),
      text jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (revision_id, locale, translator_version, field)
    )
  `
  yield* sql`
    CREATE FUNCTION recipe_translations_purge() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      DELETE FROM recipe_translations WHERE revision_id = NEW.id;
      RETURN NULL;
    END
    $$
  `
  yield* sql`
    CREATE TRIGGER recipe_translations_purge AFTER UPDATE OF content ON recipe_revisions
      FOR EACH ROW WHEN (NEW.content IS NULL) EXECUTE FUNCTION recipe_translations_purge()
  `
})
