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

const as = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive, KitchenNoteRepositoryLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, home))
      )
    )
  )

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none() })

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
              checkpoint: Option.some(oldTurn)
            })
            yield* checkpoints.close(oldTurn, Option.none())
            const recentTurn = yield* checkpoints.open
            yield* Effect.provideService(notes.create("Майонез домашній"), ChangeContext, {
              checkpoint: Option.some(recentTurn)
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
          revisionsPurged: 1,
          chatThreadsPurged: 1
        })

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
          revisionsPurged: 0,
          chatThreadsPurged: 0
        })
      })
    )
  })
})
