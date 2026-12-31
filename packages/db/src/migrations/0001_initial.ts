import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * The first schema. Constraints restate the domain's invariants, so a bug in a repository fails
 * loudly instead of storing a value the domain could never have made. Every aggregate a checkpoint
 * can touch has a `version` and a `deleted_at` tombstone.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE households (
      id uuid PRIMARY KEY,
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE members (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      oidc_subject text NOT NULL UNIQUE,
      display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
      locale text NOT NULL CHECK (locale IN ('en', 'uk')),
      theme text NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark', 'prettyPink')),
      food jsonb NOT NULL DEFAULT '{"allergies": [], "dislikes": []}',
      daily_kcal_target numeric CHECK (daily_kcal_target BETWEEN 500 AND 10000),
      created_at timestamptz NOT NULL DEFAULT now(),
      left_at timestamptz
    )
  `
  yield* sql`CREATE INDEX members_household_idx ON members (household_id)`
  // Body data has its own table and is never joined into a Household-visible read.
  yield* sql`
    CREATE TABLE member_private (
      member_id uuid PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE,
      body jsonb,
      daily_kcal_override numeric CHECK (daily_kcal_override BETWEEN 500 AND 10000)
    )
  `
  yield* sql`
    CREATE TABLE member_sessions (
      token_hash text PRIMARY KEY,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE household_invites (
      token_hash text PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      invited_by uuid NOT NULL REFERENCES members (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      used_by uuid REFERENCES members (id),
      revoked_at timestamptz,
      CHECK ((used_at IS NULL) = (used_by IS NULL))
    )
  `
  yield* sql`
    CREATE TABLE telegram_link_tokens (
      token_hash text PRIMARY KEY,
      telegram_user_id bigint NOT NULL,
      telegram_username text,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE telegram_links (
      telegram_user_id bigint PRIMARY KEY,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      linked_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`
    CREATE TABLE household_targets (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      target jsonb NOT NULL CHECK (target ? '_tag'),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE kitchen_notes (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      author_id uuid NOT NULL REFERENCES members (id),
      text text CHECK (length(text) BETWEEN 1 AND 500),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz,
      purged_at timestamptz,
      CHECK ((text IS NULL) = (purged_at IS NOT NULL)),
      CHECK (purged_at IS NULL OR deleted_at IS NOT NULL)
    )
  `
  yield* sql`
    CREATE TABLE recipes (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      current_revision_id uuid NOT NULL,
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz
    )
  `
  yield* sql`CREATE INDEX recipes_household_idx ON recipes (household_id) WHERE deleted_at IS NULL`
  yield* sql`
    CREATE TABLE recipe_revisions (
      id uuid PRIMARY KEY,
      recipe_id uuid NOT NULL REFERENCES recipes (id) DEFERRABLE INITIALLY DEFERRED,
      number integer NOT NULL CHECK (number >= 1),
      content jsonb,
      macro_override jsonb,
      image jsonb,
      author_id uuid NOT NULL REFERENCES members (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      purged_at timestamptz,
      UNIQUE (recipe_id, number),
      CHECK ((content IS NULL) = (purged_at IS NOT NULL))
    )
  `
  yield* sql`
    ALTER TABLE recipes ADD CONSTRAINT recipes_current_revision_fk
      FOREIGN KEY (current_revision_id) REFERENCES recipe_revisions (id) DEFERRABLE INITIALLY DEFERRED
  `
  // RecipeRevisions are append-only. The one exception is the purge after the undo window, which
  // clears the content and sets purged_at, and nothing else.
  yield* sql`
    CREATE FUNCTION recipe_revisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'recipe_revisions are append-only';
      END IF;
      IF OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.content IS NULL
         AND NEW.macro_override IS NULL AND NEW.image IS NULL
         AND (NEW.id, NEW.recipe_id, NEW.number, NEW.author_id, NEW.created_at)
           = (OLD.id, OLD.recipe_id, OLD.number, OLD.author_id, OLD.created_at) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'recipe_revisions are append-only';
    END
    $$
  `
  yield* sql`
    CREATE TRIGGER recipe_revisions_append_only BEFORE UPDATE OR DELETE ON recipe_revisions
      FOR EACH ROW EXECUTE FUNCTION recipe_revisions_append_only()
  `
  yield* sql`
    CREATE TABLE agent_checkpoints (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      author_id uuid NOT NULL REFERENCES members (id),
      state text NOT NULL CHECK (state IN ('Open', 'Closed', 'Undone')),
      cart_diff jsonb,
      -- The SilpoConnection whose cart the diff changed. No foreign key: a deleted connection
      -- leaves the record, and undo then reports that the cart can't be reached.
      cart_connection_id uuid,
      undo_of uuid REFERENCES agent_checkpoints (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      closed_at timestamptz,
      undone_at timestamptz,
      purged_at timestamptz,
      CHECK ((state = 'Open') = (closed_at IS NULL)),
      CHECK ((state = 'Undone') = (undone_at IS NOT NULL)),
      CHECK ((cart_diff IS NULL) = (cart_connection_id IS NULL))
    )
  `
  yield* sql`
    CREATE TABLE checkpoint_entries (
      checkpoint_id uuid NOT NULL REFERENCES agent_checkpoints (id) ON DELETE CASCADE,
      position integer NOT NULL CHECK (position >= 0),
      kind text NOT NULL
        CHECK (kind IN ('Recipe', 'WeeklyPlan', 'MealSlot', 'ShoppingList', 'KitchenNote', 'Household')),
      aggregate_id uuid NOT NULL,
      before jsonb,
      after jsonb,
      version_after integer NOT NULL CHECK (version_after >= 0),
      PRIMARY KEY (checkpoint_id, position)
    )
  `
  yield* sql`CREATE INDEX checkpoint_entries_aggregate_idx ON checkpoint_entries (kind, aggregate_id)`
  yield* sql`
    CREATE TABLE weekly_plans (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz
    )
  `
  yield* sql`
    CREATE UNIQUE INDEX weekly_plans_week_idx ON weekly_plans (household_id, week_start) WHERE deleted_at IS NULL
  `
  yield* sql`
    CREATE TABLE meal_slots (
      id uuid PRIMARY KEY,
      weekly_plan_id uuid NOT NULL REFERENCES weekly_plans (id),
      day smallint NOT NULL CHECK (day BETWEEN 0 AND 6),
      meal text NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
      recipe_id uuid REFERENCES recipes (id),
      servings integer NOT NULL CHECK (servings BETWEEN 1 AND 100),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE shopping_lists (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      weekly_plan_id uuid REFERENCES weekly_plans (id),
      items jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array'),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      deleted_at timestamptz
    )
  `
  // One connection per Member. Tokens are ciphertext only, labelled with the key that made them.
  // refresh_started_at marks a refresh in progress, so a crash between Silpo rotating the token
  // and this row being written is found and reported as needing reauthorization.
  yield* sql`
    CREATE TABLE silpo_connections (
      id uuid PRIMARY KEY,
      member_id uuid NOT NULL UNIQUE REFERENCES members (id) ON DELETE CASCADE,
      household_id uuid NOT NULL REFERENCES households (id),
      shared_with_household boolean NOT NULL DEFAULT false,
      status text NOT NULL CHECK (status IN ('Connected', 'ReauthorizationRequired')),
      key_id text NOT NULL,
      ciphertext text NOT NULL,
      refresh_started_at timestamptz
    )
  `
  // A Household has at most one shared cart at a time (docs/ARCHITECTURE.md, packages/silpo).
  yield* sql`
    CREATE UNIQUE INDEX silpo_connections_one_shared_cart ON silpo_connections (household_id)
    WHERE shared_with_household
  `
  yield* sql`
    CREATE TABLE chat_threads (
      id uuid PRIMARY KEY,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      household_id uuid NOT NULL REFERENCES households (id),
      title text CHECK (length(title) BETWEEN 1 AND 120),
      shared_with_household boolean NOT NULL DEFAULT false,
      provider_session_id text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )
  `
  yield* sql`
    CREATE TABLE chat_messages (
      thread_id uuid NOT NULL REFERENCES chat_threads (id) ON DELETE CASCADE,
      position integer NOT NULL CHECK (position >= 0),
      author text NOT NULL CHECK (author IN ('member', 'agent')),
      text text NOT NULL CHECK (length(text) <= 20000),
      at timestamptz NOT NULL,
      PRIMARY KEY (thread_id, position)
    )
  `
  yield* sql`
    CREATE TABLE import_jobs (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      requested_by uuid NOT NULL REFERENCES members (id),
      source jsonb NOT NULL CHECK (source ? '_tag'),
      stage jsonb NOT NULL CHECK (stage->>'_tag' IN (
        'Validating', 'ReadingSource', 'Downloading', 'SamplingFrames', 'Extracting', 'Grounding',
        'Completed', 'NeedsInput', 'Failed'
      )),
      recipe_id uuid REFERENCES recipes (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`
    CREATE TABLE cooking_sessions (
      id uuid PRIMARY KEY,
      member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
      recipe_revision_id uuid NOT NULL REFERENCES recipe_revisions (id),
      servings integer NOT NULL CHECK (servings BETWEEN 1 AND 100),
      step integer NOT NULL DEFAULT 0 CHECK (step >= 0),
      started_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`
    CREATE TABLE media (
      id uuid PRIMARY KEY,
      household_id uuid NOT NULL REFERENCES households (id),
      path text NOT NULL UNIQUE,
      content_type text NOT NULL CHECK (content_type = 'image/webp'),
      bytes integer NOT NULL CHECK (bytes > 0),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
})
