import { assert, describe, layer } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { awaitSchema, migrate } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const ids = {
  household: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a50",
  member: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a51",
  recipe: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a52",
  revision: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a53",
  plan: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a54",
  otherPlan: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55"
}

const dropCookingTimers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`DROP TABLE browser_timers, timer_reports, meal_prep_timers`
})

/** Takes 0023 and what follows it back, for a test that runs the migrations again from before it. */
const dropMealPreps = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`DROP TABLE meal_preps, meal_prep_revisions CASCADE`
  yield* sql`DROP FUNCTION meal_prep_revisions_append_only`
  yield* sql`ALTER TABLE chat_messages DROP COLUMN message_id`
  yield* sql`DROP TABLE push_subscriptions`
  yield* dropCookingTimers
})

describe.skipIf(!hasTestDatabase)("migrations", () => {
  layer(TestDatabase)((it) => {
    it.effect("create every table from an empty database", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ table_name: string }>`
          SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name <> 'refood_migrations'
          ORDER BY table_name
        `
        assert.deepStrictEqual(
          rows.map((row) => row.table_name),
          [
            "agent_checkpoints",
            "browser_timers",
            "chat_cards",
            "chat_messages",
            "chat_photos",
            "chat_threads",
            "checkpoint_entries",
            "chef_model",
            "cooking_sessions",
            "food_corrections",
            "food_estimate_asks",
            "food_estimates",
            "household_invites",
            "household_targets",
            "households",
            "import_jobs",
            "kitchen_notes",
            "mcp_authorization_requests",
            "mcp_clients",
            "mcp_codes",
            "mcp_grants",
            "mcp_tokens",
            "meal_prep_revisions",
            "meal_prep_timers",
            "meal_preps",
            "meal_slots",
            "media",
            "member_avatars",
            "member_private",
            "member_sessions",
            "members",
            "pantry_items",
            "personal_tokens",
            "photo_lookups",
            "photo_source_answers",
            "photo_source_pauses",
            "push_subscriptions",
            "recipe_revisions",
            "recipe_translations",
            "recipes",
            "shopping_lists",
            "sign_in_attempts",
            "silpo_auth_attempts",
            "silpo_clients",
            "silpo_connections",
            "telegram_link_tokens",
            "telegram_links",
            "timer_reports",
            "weekly_plans"
          ]
        )
      })
    )

    it.effect("keep recipe revisions append-only, except for the purge", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${ids.household}, 'Home')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${ids.member}, ${ids.household}, 'subject-1', 'Оля', 'uk')
        `
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO recipes (id, household_id, current_revision_id)
              VALUES (${ids.recipe}, ${ids.household}, ${ids.revision})
            `
            yield* sql`
              INSERT INTO recipe_revisions (id, recipe_id, number, content, author_id)
              VALUES (${ids.revision}, ${ids.recipe}, 1, '{"title": "Борщ"}', ${ids.member})
            `
          })
        )
        const edit = yield* Effect.flip(
          sql`UPDATE recipe_revisions SET content = '{"title": "x"}' WHERE id = ${ids.revision}`
        )
        assert.strictEqual(edit._tag, "SqlError")
        const remove = yield* Effect.flip(sql`DELETE FROM recipe_revisions WHERE id = ${ids.revision}`)
        assert.strictEqual(remove._tag, "SqlError")
        yield* sql`UPDATE recipe_revisions SET content = NULL, purged_at = now() WHERE id = ${ids.revision}`
      })
    )

    it.effect("accept only a Monday as the start of a WeeklyPlan", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO weekly_plans (id, household_id, week_start)
          VALUES (${ids.plan}, ${ids.household}, '2026-12-28')
        `
        const tuesday = yield* Effect.flip(sql`
          INSERT INTO weekly_plans (id, household_id, week_start)
          VALUES (${ids.otherPlan}, ${ids.household}, '2026-12-29')
        `)
        assert.strictEqual(tuesday._tag, "SqlError")
      })
    )

    it.effect("add the Pantry to a database that stops at 0011", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DROP TABLE pantry_items`
        yield* sql`ALTER TABLE checkpoint_entries DROP CONSTRAINT checkpoint_entries_kind_check`
        yield* sql`
          ALTER TABLE checkpoint_entries ADD CONSTRAINT checkpoint_entries_kind_check
            CHECK (kind IN ('Recipe', 'WeeklyPlan', 'MealSlot', 'ShoppingList', 'KitchenNote', 'Household'))
        `
        yield* sql`DROP TABLE photo_source_answers`
        yield* sql`
          ALTER TABLE members
            DROP COLUMN whats_new_seen, DROP COLUMN tell_whats_new, DROP COLUMN predates_whats_new
        `
        yield* sql`DROP TABLE chat_photos`
        yield* sql`DROP TABLE food_estimates, food_estimate_asks`
        yield* sql`ALTER TABLE chat_messages DROP COLUMN checkpoint_id`
        yield* sql`ALTER TABLE chat_cards DROP COLUMN applied_checkpoint_id`
        yield* sql`ALTER TABLE recipe_revisions DROP COLUMN origin CASCADE`
        yield* sql`ALTER TABLE meal_slots DROP COLUMN eaten_by, DROP COLUMN state, DROP COLUMN eaten, DROP COLUMN reserved`
        yield* sql`DROP TABLE chef_model`
        yield* sql`DROP TABLE food_corrections`
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 12`
        assert.deepStrictEqual(yield* migrate, [
          [12, "pantry"],
          [13, "photo_answers"],
          [14, "whats_new"],
          [15, "chat_photos"],
          [16, "food_estimates"],
          [17, "chat_checkpoints"],
          [18, "recipe_origins"],
          [19, "meal_slot_eaters"],
          [20, "chef_model"],
          [21, "food_corrections"],
          [22, "meal_states"],
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
      })
    )

    it.effect("give a kept Recipe an origin only where the history proves it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const saved = {
          recipe: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a60",
          revision: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a61",
          thread: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a62",
          card: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a63",
          checkpoint: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a64"
        }
        yield* sql`ALTER TABLE recipe_revisions DROP COLUMN origin CASCADE`
        yield* sql`ALTER TABLE meal_slots DROP COLUMN eaten_by, DROP COLUMN state, DROP COLUMN eaten, DROP COLUMN reserved`
        yield* sql`ALTER TABLE pantry_items DROP COLUMN home_made`
        yield* sql`DROP TABLE chef_model`
        yield* sql`DROP TABLE food_corrections`
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 18`
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO recipes (id, household_id, current_revision_id)
              VALUES (${saved.recipe}, ${ids.household}, ${saved.revision})
            `
            yield* sql`
              INSERT INTO recipe_revisions (id, recipe_id, number, content, author_id)
              VALUES (${saved.revision}, ${saved.recipe}, 1, '{"title": "Сирники"}', ${ids.member})
            `
          })
        )
        yield* sql`
          INSERT INTO agent_checkpoints (id, household_id, author_id, state, closed_at)
          VALUES (${saved.checkpoint}, ${ids.household}, ${ids.member}, 'Closed', now())
        `
        yield* sql`
          INSERT INTO checkpoint_entries (checkpoint_id, position, kind, aggregate_id, after, version_after)
          VALUES (${saved.checkpoint}, 0, 'Recipe', ${saved.recipe}, '{}', 0)
        `
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, provider_session_id)
          VALUES (${saved.thread}, ${ids.member}, ${ids.household}, ${saved.thread})
        `
        yield* sql`
          INSERT INTO chat_messages (thread_id, position, author, text, at, holds_imported)
          VALUES (${saved.thread}, 0, 'agent', 'Ось ідея.', now(), false)
        `
        yield* sql`
          INSERT INTO chat_cards (id, thread_id, position, card, saved_recipe_id, saved_checkpoint_id)
          VALUES (${saved.card}, ${saved.thread}, 0, '{"_tag": "Suggestion"}', ${saved.recipe}, ${saved.checkpoint})
        `
        assert.deepStrictEqual(yield* migrate, [
          [18, "recipe_origins"],
          [19, "meal_slot_eaters"],
          [20, "chef_model"],
          [21, "food_corrections"],
          [22, "meal_states"],
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
        const origins = yield* sql<{ id: string; origin: string | null }>`
          SELECT id, origin FROM recipe_revisions WHERE id IN (${saved.revision}, ${ids.revision}) ORDER BY id
        `
        assert.deepStrictEqual(
          origins.map((row) => [row.id, row.origin]),
          [
            [ids.revision, null],
            [saved.revision, "chef"]
          ]
        )
        const rewrite = yield* Effect.flip(
          sql`UPDATE recipe_revisions SET origin = 'member' WHERE id = ${saved.revision}`
        )
        assert.strictEqual(rewrite._tag, "SqlError")
      })
    )

    it.effect("keep every MealSlot from before for everyone, as it was", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const slot = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a70"
        yield* sql`ALTER TABLE meal_slots DROP COLUMN eaten_by, DROP COLUMN state, DROP COLUMN eaten, DROP COLUMN reserved`
        yield* sql`ALTER TABLE pantry_items DROP COLUMN home_made`
        yield* sql`DROP TABLE chef_model`
        yield* sql`DROP TABLE food_corrections`
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 19`
        yield* sql`
          INSERT INTO meal_slots (id, weekly_plan_id, day, meal, recipe_id, servings, version)
          VALUES (${slot}, ${ids.plan}, 2, 'dinner', NULL, 3, 4)
        `
        assert.deepStrictEqual(yield* migrate, [
          [19, "meal_slot_eaters"],
          [20, "chef_model"],
          [21, "food_corrections"],
          [22, "meal_states"],
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
        const rows = yield* sql<{ day: number; meal: string; servings: number; version: number; everyone: boolean }>`
          SELECT day, meal, servings, version, eaten_by IS NULL AS everyone FROM meal_slots WHERE id = ${slot}
        `
        assert.deepStrictEqual(rows, [{ day: 2, meal: "dinner", servings: 3, version: 4, everyone: true }])
        for (const eaters of ["{}", `{${ids.member},NULL}`]) {
          const refused = yield* Effect.flip(sql`UPDATE meal_slots SET eaten_by = ${eaters}::uuid[] WHERE id = ${slot}`)
          assert.strictEqual(refused._tag, "SqlError")
        }
        yield* sql`DELETE FROM meal_slots WHERE id = ${slot}`
      })
    )

    it.effect("add meal states without touching the MealSlots and PantryItems there were", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const slot = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a80"
        const item = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a81"
        yield* sql`ALTER TABLE meal_slots DROP COLUMN state, DROP COLUMN eaten, DROP COLUMN reserved`
        yield* sql`ALTER TABLE pantry_items DROP COLUMN home_made`
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 22`
        yield* sql`
          INSERT INTO meal_slots (id, weekly_plan_id, day, meal, recipe_id, servings, eaten_by, version)
          VALUES (${slot}, ${ids.plan}, 2, 'dinner', NULL, 3, ${`{${ids.member}}`}::uuid[], 4)
        `
        yield* sql`
          INSERT INTO pantry_items (id, household_id, name, place, quantity, unit, version)
          VALUES (${item}, ${ids.household}, 'Rice', 'pantry', 500, 'g', 2)
        `
        assert.deepStrictEqual(yield* migrate, [
          [22, "meal_states"],
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
        assert.deepStrictEqual(
          yield* sql`SELECT day, meal, servings, version, state, eaten, reserved FROM meal_slots WHERE id = ${slot}`,
          [{ day: 2, meal: "dinner", servings: 3, version: 4, state: null, eaten: false, reserved: [] }]
        )
        assert.deepStrictEqual(
          yield* sql`SELECT name, quantity, unit, version, home_made FROM pantry_items WHERE id = ${item}`,
          [{ name: "Rice", quantity: 500, unit: "g", version: 2, home_made: null }]
        )
        for (const refused of [
          sql`UPDATE meal_slots SET state = '{"_tag": "Burnt"}' WHERE id = ${slot}`,
          sql`UPDATE meal_slots SET reserved = '{}' WHERE id = ${slot}`,
          sql`UPDATE pantry_items SET home_made = '[]' WHERE id = ${item}`
        ]) {
          assert.strictEqual((yield* Effect.flip(refused))._tag, "SqlError")
        }
        yield* sql`DELETE FROM meal_slots WHERE id = ${slot}`
        yield* sql`DELETE FROM pantry_items WHERE id = ${item}`
      })
    )

    it.effect("add the chef's model to a database with data, which stays as it was", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DROP TABLE chef_model`
        yield* sql`ALTER TABLE meal_slots DROP COLUMN state, DROP COLUMN eaten, DROP COLUMN reserved`
        yield* sql`ALTER TABLE pantry_items DROP COLUMN home_made`
        yield* sql`DROP TABLE food_corrections`
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 20`
        const everything = Effect.all(
          ["households", "members", "recipes", "recipe_revisions", "weekly_plans", "chat_messages"].map((table) =>
            // Messages gain an id later (0024), which these have none of.
            sql.unsafe<{ row: string }>(`SELECT (to_jsonb(t) - 'message_id')::text AS row FROM ${table} t ORDER BY 1`)
          )
        )
        const before = yield* everything
        assert.isAbove(before.flat().length, 0)

        assert.deepStrictEqual(yield* migrate, [
          [20, "chef_model"],
          [21, "food_corrections"],
          [22, "meal_states"],
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])

        assert.deepStrictEqual(yield* everything, before)
        // Nothing is chosen, so the server's environment still decides.
        assert.deepStrictEqual(yield* sql`SELECT * FROM chef_model`, [])
        yield* sql`INSERT INTO chef_model (effort) VALUES ('low')`
        for (const refused of [
          sql`INSERT INTO chef_model (effort) VALUES ('high')`,
          sql`INSERT INTO chef_model (singleton, effort) VALUES (false, 'high')`,
          sql`UPDATE chef_model SET effort = 'max'`,
          sql`UPDATE chef_model SET model = 'claude-other'`
        ]) {
          assert.strictEqual((yield* Effect.flip(refused))._tag, "SqlError")
        }
        yield* sql`DELETE FROM chef_model`
      })
    )

    it.effect("add MealPreps to a database with data, which stays as it was", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* dropMealPreps
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 23`
        const everything = Effect.all(
          [
            "households",
            "members",
            "recipes",
            "recipe_revisions",
            "weekly_plans",
            "agent_checkpoints",
            "checkpoint_entries"
          ].map((table) => sql.unsafe<{ row: string }>(`SELECT t::text AS row FROM ${table} t ORDER BY 1`))
        )
        const before = yield* everything
        assert.isTrue(before.every((rows) => rows.length > 0))
        assert.deepStrictEqual(yield* migrate, [
          [23, "meal_preps"],
          [24, "chat_message_ids"],
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
        assert.deepStrictEqual(yield* everything, before)

        const prep = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a90"
        const revision = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a91"
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO meal_preps (id, household_id, cook_on, current_revision_id)
              VALUES (${prep}, ${ids.household}, '2027-01-03', ${revision})
            `
            yield* sql`
              INSERT INTO meal_prep_revisions (id, meal_prep_id, number, content, covers, author_id, origin)
              VALUES (${revision}, ${prep}, 1, '{}', '[]', ${ids.member}, 'chef')
            `
          })
        )
        for (const refused of [
          sql`UPDATE meal_prep_revisions SET content = '{"title": "x"}' WHERE id = ${revision}`,
          sql`UPDATE meal_prep_revisions SET content = NULL, purged_at = now() WHERE id = ${revision}`,
          sql`DELETE FROM meal_prep_revisions WHERE id = ${revision}`,
          sql`UPDATE meal_preps SET finished = '{}' WHERE id = ${prep}`
        ]) {
          assert.strictEqual((yield* Effect.flip(refused))._tag, "SqlError")
        }
        yield* sql`UPDATE meal_prep_revisions SET content = NULL, covers = NULL, purged_at = now() WHERE id = ${revision}`
      })
    )

    it.effect("add push subscriptions to a database with data, which stays as it was", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DROP TABLE push_subscriptions`
        yield* dropCookingTimers
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 25`
        yield* sql`
          INSERT INTO member_sessions (token_hash, member_id, expires_at)
          VALUES ('kept', ${ids.member}, '2099-01-01')
        `
        const everything = Effect.all(
          ["households", "members", "member_sessions"].map((table) =>
            sql.unsafe<{ row: string }>(`SELECT t::text AS row FROM ${table} t ORDER BY 1`)
          )
        )
        const before = yield* everything
        assert.isTrue(before.every((rows) => rows.length > 0))
        assert.deepStrictEqual(yield* migrate, [
          [25, "push_subscriptions"],
          [26, "cooking_timers"]
        ])
        assert.deepStrictEqual(yield* everything, before)

        const subscribing = (endpoint: string) => sql`
          INSERT INTO push_subscriptions (session_hash, endpoint, p256dh, auth, locale)
          VALUES ('kept', ${endpoint}, ${`B${"a".repeat(86)}`}, ${"b".repeat(22)}, 'en')
        `
        assert.strictEqual((yield* Effect.flip(subscribing("http://web.push.apple.com/kept")))._tag, "SqlError")
        yield* subscribing("https://web.push.apple.com/kept")
        // As the release before this one ends a session, which knows nothing of subscriptions.
        yield* sql`DELETE FROM member_sessions WHERE token_hash = 'kept'`
        assert.deepStrictEqual(yield* sql`SELECT 1 FROM push_subscriptions`, [])
      })
    )

    it.effect("add cooking timers to a database with data, and the release before goes on as it did", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* dropCookingTimers
        yield* sql`DELETE FROM refood_migrations WHERE migration_id >= 26`
        yield* sql`
          INSERT INTO member_sessions (token_hash, member_id, expires_at)
          VALUES ('cooks', ${ids.member}, '2099-01-01')
        `
        const everything = Effect.all(
          ["households", "members", "member_sessions", "meal_preps", "meal_prep_revisions"].map((table) =>
            sql.unsafe<{ row: string }>(`SELECT t::text AS row FROM ${table} t ORDER BY 1`)
          )
        )
        const before = yield* everything
        assert.isTrue(before.every((rows) => rows.length > 0))
        assert.deepStrictEqual(yield* migrate, [[26, "cooking_timers"]])
        assert.deepStrictEqual(yield* everything, before)

        yield* sql`INSERT INTO timer_reports VALUES ('cooks', 'cooking', 1, now())`
        yield* sql`INSERT INTO browser_timers VALUES ('cooks', 'cooking', '0:0', now(), now(), 'Stir', 'Soup', '/')`
        yield* sql`INSERT INTO meal_prep_timers SELECT id, now(), ${ids.member} FROM meal_preps`
        // As the release before this one ends a session, knowing nothing of timers.
        yield* sql`DELETE FROM member_sessions WHERE token_hash = 'cooks'`
        assert.deepStrictEqual(yield* sql`SELECT 1 FROM timer_reports UNION ALL SELECT 1 FROM browser_timers`, [])
      })
    )

    // Last: it takes the newest migration's record away.
    it.effect("let a process that never migrates start only once the schema is there", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* awaitSchema
        yield* sql`DELETE FROM refood_migrations WHERE migration_id = (SELECT max(migration_id) FROM refood_migrations)`
        const waiting = yield* Effect.forkChild(Effect.flip(awaitSchema))
        const clock = yield* TestClock.withLive(Effect.sleep("5 millis")).pipe(
          Effect.andThen(TestClock.adjust("2 seconds")),
          Effect.forever,
          Effect.forkChild
        )
        assert.strictEqual((yield* Fiber.join(waiting))._tag, "SchemaBehind")
        yield* Fiber.interrupt(clock)
      })
    )
  })
})
