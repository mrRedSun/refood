import { assert, describe, layer } from "@effect/vitest"
import {
  AggregateVersion,
  AgentCheckpointId,
  type CheckpointCart,
  HouseholdId,
  MemberId,
  RecipeContent,
  SilpoConnectionId,
  SilpoProductId
} from "@refood/domain"
import { Effect, Exit, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a12")
}

const content = (title: string): RecipeContent =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "uk",
    servings: 4,
    ingredients: [
      { name: "Буряк", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: [{ text: "Зваріть.", timerSeconds: null }]
  })

/** Runs an effect as a Member, with repositories scoped to their Household. */
const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })
const inCheckpoint = (id: AgentCheckpointId) =>
  Effect.provideService(ChangeContext, { checkpoint: Option.some(id), origin: "chef" })

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const who of [home, neighbour]) {
    yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
    `
  }
})

const entriesOf = (id: AgentCheckpointId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<{ kind: string; aggregate_id: string; version_after: number }>`
      SELECT kind, aggregate_id, version_after FROM checkpoint_entries WHERE checkpoint_id = ${id} ORDER BY position
    `
  })

describe.skipIf(!hasTestDatabase)("RecipeRepository and CheckpointRepository", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () => seed)

    it.effect("append a revision for every write and record it in the open checkpoint", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const created = yield* recipes.create(content("Борщ")).pipe(inApp)
          assert.strictEqual(created.revisionNumber, 1)

          const turn = yield* checkpoints.open
          const revised = yield* recipes
            .revise(created.id, created.revisionId, content("Борщ зелений"))
            .pipe(inCheckpoint(turn))
          assert.strictEqual(revised.revisionNumber, 2)
          assert.strictEqual(revised.content.title, "Борщ зелений")
          assert.deepStrictEqual(
            (yield* entriesOf(turn)).map((entry) => [entry.kind, entry.aggregate_id, entry.version_after]),
            [["Recipe", created.id, 1]]
          )
          const history = yield* recipes.history(created.id)
          assert.deepStrictEqual(
            history.map((revision) => revision.number),
            [1, 2]
          )
        })
      )
    )

    it.effect("refuse a write based on a revision that is no longer current", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const created = yield* recipes.create(content("Вареники")).pipe(inApp)
          yield* recipes.revise(created.id, created.revisionId, content("Вареники з картоплею")).pipe(inApp)
          const stale = yield* Effect.flip(
            recipes.revise(created.id, created.revisionId, content("Вареники з вишнями")).pipe(inApp)
          )
          assert.strictEqual(stale._tag, "RevisionConflict")
          assert.strictEqual((yield* recipes.get(created.id)).content.title, "Вареники з картоплею")
        })
      )
    )

    it.effect("refuse a Member of another Household", () =>
      Effect.gen(function* () {
        const { created, turn } = yield* as(
          home,
          Effect.gen(function* () {
            const recipes = yield* RecipeRepository
            const checkpoints = yield* CheckpointRepository
            return { created: yield* recipes.create(content("Сирники")).pipe(inApp), turn: yield* checkpoints.open }
          })
        )
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const recipes = yield* RecipeRepository
            const checkpoints = yield* CheckpointRepository
            assert.strictEqual((yield* Effect.flip(recipes.get(created.id)))._tag, "NotFound")
            assert.strictEqual((yield* Effect.flip(recipes.history(created.id)))._tag, "NotFound")
            assert.strictEqual(
              (yield* Effect.flip(recipes.revise(created.id, created.revisionId, content("x")).pipe(inApp)))._tag,
              "NotFound"
            )
            assert.strictEqual((yield* Effect.flip(checkpoints.undo(turn)))._tag, "NotFound")
            assert.strictEqual(
              (yield* Effect.flip(recipes.remove(created.id, created.version).pipe(inApp)))._tag,
              "NotFound"
            )
            assert.strictEqual((yield* Effect.flip(checkpoints.state(turn)))._tag, "NotFound")
            assert.strictEqual((yield* Effect.flip(checkpoints.close(turn, Option.none())))._tag, "NotFound")
            // A write recorded into another Household's turn is a broken invariant: it dies, and
            // the write is rolled back with it.
            const sql = yield* SqlClient.SqlClient
            const count = sql<{ n: number }>`SELECT count(*)::int AS n FROM recipes`.pipe(
              Effect.map((rows) => rows[0]?.n)
            )
            const before = yield* count
            const exit = yield* Effect.exit(recipes.create(content("Чужий")).pipe(inCheckpoint(turn)))
            assert.isTrue(Exit.hasDies(exit))
            assert.strictEqual(yield* count, before)
          })
        )
        // The neighbour's attempts left the turn open and the Recipe as it was.
        yield* as(
          home,
          Effect.gen(function* () {
            const checkpoints = yield* CheckpointRepository
            const recipes = yield* RecipeRepository
            assert.strictEqual(yield* checkpoints.state(turn), "Open")
            assert.strictEqual((yield* recipes.get(created.id)).version, created.version)
            yield* checkpoints.close(turn, Option.none())
          })
        )
      })
    )

    it.effect("undo restores the earlier content as a new revision and records the undo", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const created = yield* recipes.create(content("Голубці")).pipe(inApp)
          const turn = yield* checkpoints.open
          yield* recipes.revise(created.id, created.revisionId, content("Голубці ліниві")).pipe(inCheckpoint(turn))
          yield* checkpoints.close(turn, Option.none())

          const result = yield* checkpoints.undo(turn)
          assert.strictEqual((yield* recipes.get(created.id)).content.title, "Голубці")
          assert.deepStrictEqual(
            (yield* recipes.history(created.id)).map((revision) => revision.number),
            [1, 2, 3]
          )
          assert.strictEqual(yield* checkpoints.state(turn), "Undone")
          assert.strictEqual((yield* entriesOf(result.undoCheckpointId)).length, 1)
        })
      )
    )

    it.effect("two concurrent undos of a cart-only checkpoint: exactly one succeeds", () =>
      as(
        home,
        Effect.gen(function* () {
          const checkpoints = yield* CheckpointRepository
          const turn = yield* checkpoints.open
          const cart: CheckpointCart = {
            connectionId: SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a99"),
            diff: [{ productId: SilpoProductId.make("silpo-1"), from: 0, to: 2 }]
          }
          yield* checkpoints.close(turn, Option.some(cart))

          const results = yield* Effect.all(
            [Effect.result(checkpoints.undo(turn)), Effect.result(checkpoints.undo(turn))],
            {
              concurrency: 2
            }
          )
          const succeeded = results.filter(Result.isSuccess)
          const failed = results.filter(Result.isFailure)
          assert.strictEqual(succeeded.length, 1)
          assert.deepStrictEqual(succeeded[0]?.success.cart, Option.some(cart))
          assert.strictEqual(failed[0]?.failure._tag, "CheckpointNotUndoable")
        })
      )
    )

    it.effect("two concurrent undos of a checkpoint with a Recipe entry: one undo, one restoring revision", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const created = yield* recipes.create(content("Вареники")).pipe(inApp)
          const turn = yield* checkpoints.open
          yield* recipes
            .revise(created.id, created.revisionId, content("Вареники з картоплею"))
            .pipe(inCheckpoint(turn))
          yield* checkpoints.close(turn, Option.none())

          const results = yield* Effect.all(
            [Effect.result(checkpoints.undo(turn)), Effect.result(checkpoints.undo(turn))],
            {
              concurrency: 2
            }
          )
          assert.strictEqual(results.filter(Result.isSuccess).length, 1)
          const failed = results.filter(Result.isFailure)
          assert.strictEqual(failed.length, 1)
          assert.strictEqual(failed[0]?.failure._tag, "CheckpointNotUndoable")
          assert.deepStrictEqual(
            (yield* recipes.history(created.id)).map((revision) => revision.number),
            [1, 2, 3]
          )
          assert.strictEqual((yield* recipes.get(created.id)).content.title, "Вареники")
        })
      )
    )

    it.effect("undo after a later change changes nothing and names what changed", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const created = yield* recipes.create(content("Деруни")).pipe(inApp)
          const turn = yield* checkpoints.open
          const revised = yield* recipes
            .revise(created.id, created.revisionId, content("Деруни зі сметаною"))
            .pipe(inCheckpoint(turn))
          yield* checkpoints.close(turn, Option.none())
          yield* recipes.revise(created.id, revised.revisionId, content("Деруни з грибами")).pipe(inApp)

          const conflict = yield* Effect.flip(checkpoints.undo(turn))
          assert.strictEqual(conflict._tag, "UndoConflict")
          if (conflict._tag === "UndoConflict") {
            assert.deepStrictEqual(conflict.changedSince, [{ kind: "Recipe", id: created.id }])
          }
          assert.strictEqual(yield* checkpoints.state(turn), "Closed")
          assert.strictEqual((yield* recipes.get(created.id)).content.title, "Деруни з грибами")
        })
      )
    )

    it.effect("undo of a delete restores the content from its tombstone", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const created = yield* recipes.create(content("Кутя")).pipe(inApp)
          const turn = yield* checkpoints.open
          yield* recipes.remove(created.id, created.version).pipe(inCheckpoint(turn))
          yield* checkpoints.close(turn, Option.none())
          assert.strictEqual((yield* Effect.flip(recipes.get(created.id)))._tag, "NotFound")

          yield* checkpoints.undo(turn)
          assert.strictEqual((yield* recipes.get(created.id)).content.title, "Кутя")
        })
      )
    )

    it.effect("undo of a creation leaves a tombstone", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const turn = yield* checkpoints.open
          const created = yield* recipes.create(content("Узвар")).pipe(inCheckpoint(turn))
          yield* checkpoints.close(turn, Option.none())
          yield* checkpoints.undo(turn)
          assert.strictEqual((yield* Effect.flip(recipes.get(created.id)))._tag, "NotFound")
        })
      )
    )

    it.effect("refuse to undo an open checkpoint", () =>
      as(
        home,
        Effect.gen(function* () {
          const checkpoints = yield* CheckpointRepository
          const turn = yield* checkpoints.open
          const error = yield* Effect.flip(checkpoints.undo(turn))
          assert.strictEqual(error._tag, "CheckpointNotUndoable")
          assert.strictEqual(AgentCheckpointId.make(turn), turn)
        })
      )
    )

    it.effect("list the live Recipes, newest first, filtered by title as plain text", () =>
      Effect.gen(function* () {
        const ours = yield* as(
          home,
          Effect.gen(function* () {
            const recipes = yield* RecipeRepository
            yield* inApp(recipes.create(content("Галушки 100%")))
            const deleted = yield* inApp(recipes.create(content("Галушки з вишнями")))
            yield* inApp(recipes.remove(deleted.id, deleted.version))
            const all = yield* recipes.list({ query: Option.none(), limit: 50 })
            assert.isTrue(all.every((recipe) => recipe.id !== deleted.id))
            const found = yield* recipes.list({ query: Option.some("галушки"), limit: 50 })
            assert.deepStrictEqual(
              found.map((recipe) => recipe.content.title),
              ["Галушки 100%"]
            )
            const wildcard = yield* recipes.list({ query: Option.some("%"), limit: 50 })
            assert.deepStrictEqual(
              wildcard.map((recipe) => recipe.content.title),
              ["Галушки 100%"]
            )
            return new Set([...all.map((recipe) => recipe.id), deleted.id])
          })
        )
        // Run apart from the home Member's layer: a nested provide would reuse its memoized repository.
        assert.isAbove(ours.size, 1)
        const theirs = yield* as(
          neighbour,
          Effect.flatMap(RecipeRepository, (other) =>
            Effect.all([
              other.list({ query: Option.none(), limit: 50 }),
              other.list({ query: Option.some("галушки"), limit: 50 })
            ])
          )
        )
        for (const listed of theirs) {
          assert.isTrue(listed.every((recipe) => !ours.has(recipe.id)))
        }
      })
    )

    it.effect("list the Household's deleted Recipes that can still be restored, latest first", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const remove = (who: typeof home, title: string) =>
          as(
            who,
            Effect.gen(function* () {
              const recipes = yield* RecipeRepository
              const created = yield* recipes.create(content(title)).pipe(inApp)
              yield* recipes.remove(created.id, created.version).pipe(inApp)
              return created.id
            })
          )
        const listDeleted = (who: typeof home, limit?: number) =>
          as(
            who,
            Effect.flatMap(RecipeRepository, (recipes) => recipes.listDeleted(limit === undefined ? {} : { limit }))
          )
        yield* sql`UPDATE recipes SET deleted_at = now() - interval '8 days' WHERE deleted_at IS NOT NULL`
        const earlier = yield* remove(home, "Вчорашній суп")
        yield* sql`UPDATE recipes SET deleted_at = now() - interval '1 day' WHERE id = ${earlier}`
        const latest = yield* remove(home, "Сьогоднішній суп")
        const theirs = yield* remove(neighbour, "Їхній суп")

        assert.deepStrictEqual(
          (yield* listDeleted(home)).map((recipe) => recipe.id),
          [latest, earlier]
        )
        assert.deepStrictEqual(
          (yield* listDeleted(home, 1)).map((recipe) => recipe.content.title),
          ["Сьогоднішній суп"]
        )
        assert.deepStrictEqual(
          (yield* listDeleted(neighbour)).map((recipe) => recipe.id),
          [theirs]
        )
      })
    )

    it.effect("undelete brings a deleted Recipe back as a new revision, once", () =>
      as(
        home,
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const recipe = yield* inApp(recipes.create(content("Пампушки")))
          yield* inApp(recipes.remove(recipe.id, recipe.version))
          const back = yield* inApp(recipes.undelete(recipe.id, AggregateVersion.make(recipe.version + 1)))
          assert.strictEqual(back.content.title, "Пампушки")
          assert.strictEqual(back.revisionNumber, 2)
          const again = yield* Effect.flip(inApp(recipes.undelete(recipe.id, back.version)))
          assert.strictEqual(again._tag, "NotFound")
        })
      )
    )

    it.effect("undelete refuses another Household's Recipe and one whose content was purged", () =>
      Effect.gen(function* () {
        const recipe = yield* as(
          home,
          Effect.gen(function* () {
            const recipes = yield* RecipeRepository
            const created = yield* inApp(recipes.create(content("Млинці")))
            yield* inApp(recipes.remove(created.id, created.version))
            return created
          })
        )
        const deletedVersion = AggregateVersion.make(recipe.version + 1)
        const foreign = yield* as(
          neighbour,
          Effect.flatMap(RecipeRepository, (other) => Effect.flip(inApp(other.undelete(recipe.id, deletedVersion))))
        )
        assert.strictEqual(foreign._tag, "NotFound")
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE recipe_revisions SET content = NULL, purged_at = now() WHERE recipe_id = ${recipe.id}`
        const purged = yield* as(
          home,
          Effect.flatMap(RecipeRepository, (recipes) => Effect.flip(inApp(recipes.undelete(recipe.id, deletedVersion))))
        )
        assert.strictEqual(purged._tag, "NotFound")
      })
    )
  })
})
