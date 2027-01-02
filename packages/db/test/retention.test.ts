import { assert, describe, layer } from "@effect/vitest"
import { HouseholdId, MemberId, RecipeContent } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  KitchenNoteRepository,
  KitchenNoteRepositoryLive,
  purgeExpired,
  RecipeRepository,
  RecipeRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c11")
}

const salad = Schema.decodeUnknownSync(RecipeContent)({
  title: "Олів'є",
  locale: "uk",
  servings: 6,
  ingredients: [],
  steps: []
})

const asMemberOf =
  (scope: typeof home) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive, KitchenNoteRepositoryLive).pipe(
          Layer.provideMerge(Layer.succeed(HouseholdScope, scope))
        )
      )
    )

const as = asMemberOf(home)

const seedHousehold = (scope: typeof home, subject: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO households (id, name) VALUES (${scope.householdId}, 'Household')`
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${scope.memberId}, ${scope.householdId}, ${subject}, 'Member', 'uk')
    `
  })

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

describe.skipIf(!hasTestDatabase)("purgeExpired", () => {
  layer(TestDatabase)((it) => {
    it.effect("purges what the undo window no longer covers, and only that", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${home.householdId}, 'Household')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${home.memberId}, ${home.householdId}, 'subject-retention', 'Member', 'uk')
        `
        const ids = yield* as(
          Effect.gen(function* () {
            const recipes = yield* RecipeRepository
            const notes = yield* KitchenNoteRepository
            const checkpoints = yield* CheckpointRepository

            const oldTurn = yield* checkpoints.open
            const recipe = yield* Effect.provideService(recipes.create(salad), ChangeContext, {
              checkpoint: Option.some(oldTurn),
              origin: "chef"
            })
            yield* checkpoints.close(oldTurn, Option.none())
            const recentTurn = yield* checkpoints.open
            yield* Effect.provideService(notes.create("Майонез домашній"), ChangeContext, {
              checkpoint: Option.some(recentTurn),
              origin: "chef"
            })
            yield* checkpoints.close(recentTurn, Option.none())
            const abandoned = yield* checkpoints.open

            const oldNote = yield* inApp(notes.create("Старий запис"))
            yield* inApp(notes.remove(oldNote.id, oldNote.version))
            const newNote = yield* inApp(notes.create("Свіжий запис"))
            yield* inApp(notes.remove(newNote.id, newNote.version))
            const deleted = yield* inApp(recipes.create(salad))
            yield* inApp(recipes.remove(deleted.id, deleted.version))
            return {
              oldTurn,
              recentTurn,
              abandoned,
              recipe: recipe.id,
              oldNote: oldNote.id,
              newNote: newNote.id,
              deleted: deleted.id
            }
          })
        )
        const thread = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c21"
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, title, provider_session_id, deleted_at)
          VALUES (${thread}, ${home.memberId}, ${home.householdId}, 'Новий рік', 'session-retention', now() - interval '8 days')
        `
        yield* sql`INSERT INTO chat_messages (thread_id, position, author, text, at) VALUES (${thread}, 0, 'member', 'Що на стіл?', now())`

        yield* sql`
          INSERT INTO import_jobs (id, household_id, requested_by, source, stage, draft, created_at)
          VALUES
            (gen_random_uuid(), ${home.householdId}, ${home.memberId}, '{"_tag":"Text","text":"Старе"}',
              '{"_tag":"NeedsInput","ask":"enterServings"}', '{}', now() - interval '8 days'),
            (gen_random_uuid(), ${home.householdId}, ${home.memberId}, '{"_tag":"Text","text":"Нове"}',
              '{"_tag":"Completed"}', NULL, now())
        `
        yield* sql`
          INSERT INTO silpo_auth_attempts (
            state_hash, session_hash, member_id, household_id, issuer, client_id, code_verifier, return_to, expires_at
          )
          SELECT name, 'session', ${home.memberId}, ${home.householdId}, 'https://issuer.test', 'client',
            ${"v".repeat(43)}, '/profile', now() + lifetime
          FROM (VALUES ('expired', interval '-1 minute'), ('pending', interval '10 minutes')) AS attempts (name, lifetime)
        `

        yield* sql`
          INSERT INTO member_sessions (token_hash, member_id, expires_at)
          VALUES ('timers', ${home.memberId}, now() + interval '1 day')
        `
        yield* sql`
          INSERT INTO timer_reports (session_hash, source, revision, reported_at)
          VALUES ('timers', 'old', 1, now() - interval '2 days'), ('timers', 'long', 1, now() - interval '2 days')
        `
        yield* sql`
          INSERT INTO browser_timers (session_hash, source, key, ends_at, due_at, cue, dish, path)
          SELECT 'timers', source, '0:0', now() + due, now() + due, 'Вийняти', 'Борщ', '/'
          FROM (VALUES ('old', interval '-25 hours'), ('long', interval '5 minutes')) AS timers (source, due)
        `

        // Age what should be past the window, and the open turn past a turn's time limit.
        yield* sql`UPDATE agent_checkpoints SET closed_at = now() - interval '8 days' WHERE id = ${ids.oldTurn}`
        yield* sql`UPDATE agent_checkpoints SET created_at = now() - interval '2 hours' WHERE id = ${ids.abandoned}`
        yield* sql`UPDATE kitchen_notes SET deleted_at = now() - interval '8 days' WHERE id = ${ids.oldNote}`
        yield* sql`UPDATE recipes SET deleted_at = now() - interval '8 days' WHERE id = ${ids.deleted}`

        const report = yield* purgeExpired
        assert.deepStrictEqual(report, {
          closedAbandoned: 1,
          checkpointsPurged: 1,
          kitchenNotesPurged: 1,
          pantryItemsPurged: 0,
          mealSlotsPurged: 0,
          revisionsPurged: 1,
          mealPrepRevisionsPurged: 0,
          chatThreadsPurged: 1,
          leftMembersCleared: 0,
          importJobsPurged: 1,
          silpoAttemptsPurged: 1,
          cookingTimersPurged: 1
        })
        assert.deepStrictEqual(yield* sql`SELECT source->>'text' AS text FROM import_jobs`, [{ text: "Нове" }])
        assert.deepStrictEqual(yield* sql`SELECT state_hash FROM silpo_auth_attempts`, [{ state_hash: "pending" }])

        assert.deepStrictEqual(yield* sql`SELECT source FROM browser_timers`, [{ source: "long" }])
        assert.deepStrictEqual(yield* sql`SELECT source FROM timer_reports`, [{ source: "long" }])

        const entries = yield* sql<{ checkpoint_id: string; before: unknown; after: unknown; kind: string }>`
          SELECT checkpoint_id, before, after, kind FROM checkpoint_entries ORDER BY checkpoint_id, position
        `
        const oldEntry = entries.find((row) => row.checkpoint_id === ids.oldTurn)
        const recentEntry = entries.find((row) => row.checkpoint_id === ids.recentTurn)
        assert.deepStrictEqual([oldEntry?.kind, oldEntry?.before, oldEntry?.after], ["Recipe", null, null])
        assert.isNotNull(recentEntry?.after)

        const notes = yield* sql<{ id: string; text: string | null }>`SELECT id, text FROM kitchen_notes`
        assert.isNull(notes.find((row) => row.id === ids.oldNote)?.text)
        assert.strictEqual(notes.find((row) => row.id === ids.newNote)?.text, "Свіжий запис")

        const revisions = yield* sql<{
          recipe_id: string
          content: unknown
        }>`SELECT recipe_id, content FROM recipe_revisions`
        assert.isNull(revisions.find((row) => row.recipe_id === ids.deleted)?.content)
        assert.isNotNull(revisions.find((row) => row.recipe_id === ids.recipe)?.content)

        assert.strictEqual((yield* sql`SELECT 1 FROM chat_messages WHERE thread_id = ${thread}`).length, 0)

        const undo = yield* as(
          Effect.flatMap(CheckpointRepository, (checkpoints) => Effect.flip(checkpoints.undo(ids.oldTurn)))
        )
        assert.strictEqual(undo._tag, "UndoWindowPassed")
        const state = yield* as(Effect.flatMap(CheckpointRepository, (checkpoints) => checkpoints.state(ids.abandoned)))
        assert.strictEqual(state, "Closed")

        assert.deepStrictEqual(yield* purgeExpired, {
          closedAbandoned: 0,
          checkpointsPurged: 0,
          kitchenNotesPurged: 0,
          pantryItemsPurged: 0,
          mealSlotsPurged: 0,
          revisionsPurged: 0,
          mealPrepRevisionsPurged: 0,
          chatThreadsPurged: 0,
          leftMembersCleared: 0,
          importJobsPurged: 0,
          silpoAttemptsPurged: 0,
          cookingTimersPurged: 0
        })
      })
    )

    it.effect("keeps a deleted note while a checkpoint that can still be undone names it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const scope = {
          householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c02"),
          memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c12")
        }
        yield* seedHousehold(scope, "subject-retention-gap")
        const asThem = asMemberOf(scope)
        const { note, turn, recipe } = yield* asThem(
          Effect.gen(function* () {
            const notes = yield* KitchenNoteRepository
            const recipes = yield* RecipeRepository
            const checkpoints = yield* CheckpointRepository
            const note = yield* inApp(notes.create("Духовка гріє сильніше справа"))
            const recipe = yield* inApp(recipes.create(salad))
            const turn = yield* checkpoints.open
            const inTurn = Effect.provideService(ChangeContext, { checkpoint: Option.some(turn), origin: "chef" })
            yield* inTurn(notes.remove(note.id, note.version))
            yield* inTurn(recipes.remove(recipe.id, recipe.version))
            yield* checkpoints.close(turn, Option.none())
            return { note: note.id, turn, recipe: recipe.id }
          })
        )
        // Deleted eight days ago by a turn that closed six days ago: the turn can still be undone.
        yield* sql`UPDATE kitchen_notes SET deleted_at = now() - interval '8 days' WHERE id = ${note}`
        yield* sql`UPDATE recipes SET deleted_at = now() - interval '8 days' WHERE id = ${recipe}`
        yield* sql`UPDATE agent_checkpoints SET closed_at = now() - interval '6 days' WHERE id = ${turn}`
        const report = yield* purgeExpired
        assert.strictEqual(report.kitchenNotesPurged, 0)
        assert.strictEqual(report.revisionsPurged, 0)

        yield* asThem(Effect.flatMap(CheckpointRepository, (checkpoints) => checkpoints.undo(turn)))
        const restored = yield* sql<{ text: string | null; deleted_at: unknown }>`
          SELECT text, deleted_at FROM kitchen_notes WHERE id = ${note}
        `
        assert.deepStrictEqual(restored[0], { text: "Духовка гріє сильніше справа", deleted_at: null })
        const content = yield* sql<{ purged: number }>`
          SELECT count(*)::int AS purged FROM recipe_revisions WHERE recipe_id = ${recipe} AND content IS NULL
        `
        assert.strictEqual(content[0]?.purged, 0)
      })
    )

    it.effect("removes a Member's private data once they leave, and keeps what they shared", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const scope = {
          householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c03"),
          memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c13")
        }
        const stays = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c14")
        yield* seedHousehold(scope, "subject-retention-leaver")
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale, daily_kcal_target)
          VALUES (${stays}, ${scope.householdId}, 'subject-retention-stays', 'Stays', 'uk', 2100)
        `
        const leaver = scope.memberId
        for (const member of [leaver, stays]) {
          yield* sql`UPDATE members SET daily_kcal_target = 1800 WHERE id = ${member}`
          yield* sql`INSERT INTO member_private (member_id, body) VALUES (${member}, '{}')`
          yield* sql`
            INSERT INTO chat_threads (id, member_id, household_id, provider_session_id)
            VALUES (gen_random_uuid(), ${member}, ${scope.householdId}, ${`private-${member}`})
          `
          yield* sql`
            INSERT INTO member_sessions (token_hash, member_id, expires_at)
            VALUES (${`hash-${member}`}, ${member}, now() + interval '1 day')
          `
          yield* sql`
            INSERT INTO silpo_connections (id, member_id, household_id, status, key_id, ciphertext)
            VALUES (gen_random_uuid(), ${member}, ${scope.householdId}, 'Connected', 'key-1', 'eA==')
          `
        }
        const sharedThread = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c31"
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, shared_with_household, provider_session_id)
          VALUES (${sharedThread}, ${leaver}, ${scope.householdId}, true, 'shared-leaver')
        `
        yield* sql`UPDATE members SET left_at = now() WHERE id = ${leaver}`

        const report = yield* purgeExpired
        assert.strictEqual(report.leftMembersCleared, 1)
        const count = (table: "member_private" | "member_sessions" | "silpo_connections", member: MemberId) =>
          sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql(table)} WHERE member_id = ${member}`.pipe(
            Effect.map((rows) => rows[0]?.n)
          )
        for (const table of ["member_private", "member_sessions", "silpo_connections"] as const) {
          assert.strictEqual(yield* count(table, leaver), 0, table)
          assert.strictEqual(yield* count(table, stays), 1, table)
        }
        const threads = yield* sql<{ id: string; member_id: string }>`
          SELECT id, member_id FROM chat_threads WHERE household_id = ${scope.householdId} ORDER BY member_id
        `
        assert.deepStrictEqual(
          threads.filter((row) => row.member_id === leaver).map((row) => row.id),
          [sharedThread]
        )
        assert.strictEqual(threads.filter((row) => row.member_id === stays).length, 1)
        const targets = yield* sql<{ id: string; daily_kcal_target: unknown }>`
          SELECT id, daily_kcal_target FROM members WHERE household_id = ${scope.householdId} ORDER BY id
        `
        assert.deepStrictEqual(
          targets.map((row) => [row.id, row.daily_kcal_target === null]),
          [
            [leaver, true],
            [stays, false]
          ]
        )
        assert.strictEqual((yield* purgeExpired).leftMembersCleared, 0)
      })
    )
  })
})
