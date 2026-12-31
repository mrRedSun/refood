import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * What lets a photo arrive later. Additive only, so the previous release keeps running while this
 * migration rolls out.
 *
 * - `photo_lookups` holds each dish still without a photo: a chat card, or a Recipe at the revision
 *   the chef saved. A row is written before the first search and deleted once it is settled.
 * - `photo_source_pauses` holds which photo sources asked to be left alone, and until when.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE photo_lookups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      household_id uuid NOT NULL REFERENCES households (id) ON DELETE CASCADE,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      card_id uuid REFERENCES chat_cards (id) ON DELETE CASCADE,
      recipe_id uuid REFERENCES recipes (id) ON DELETE CASCADE,
      revision_id uuid,
      dish jsonb NOT NULL,
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      created_at timestamptz NOT NULL,
      due_at timestamptz NOT NULL,
      CHECK ((card_id IS NULL) <> (recipe_id IS NULL)),
      CHECK ((recipe_id IS NULL) = (revision_id IS NULL))
    )
  `
  yield* sql`CREATE UNIQUE INDEX photo_lookups_card_idx ON photo_lookups (card_id)`
  yield* sql`CREATE UNIQUE INDEX photo_lookups_recipe_idx ON photo_lookups (recipe_id)`
  yield* sql`CREATE INDEX photo_lookups_due_idx ON photo_lookups (due_at)`
  yield* sql`
    CREATE TABLE photo_source_pauses (
      source_group text PRIMARY KEY,
      until timestamptz NOT NULL
    )
  `
})
