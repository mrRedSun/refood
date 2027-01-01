import { assert, describe, layer } from "@effect/vitest"
import {
  ChatCardId,
  ChatMessage,
  ChatThreadId,
  ChatThreadStore,
  HouseholdId,
  MemberId,
  RecipeContent,
  type RecipeOrigin,
  ToolCard
} from "@refood/domain"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  ChatThreadStoreLive,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive,
  SuggestionStore,
  SuggestionStoreLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6a01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6a11")
}
const thread = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6c01")

const content = (title: string): RecipeContent =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "uk",
    servings: 4,
    ingredients: [
      { name: "Буряк", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: [{ text: "Зварити.", timerSeconds: null }]
  })

const as = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive, ChatThreadStoreLive, SuggestionStoreLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, home))
      )
    )
  )

const by = (origin: RecipeOrigin) => Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin })

/** A reply that showed one suggestion, kept as a turn that did or did not read outside text. */
const suggested = (id: string, holdsImported: boolean) =>
  Effect.gen(function* () {
    const threads = yield* ChatThreadStore
    const cardId = ChatCardId.make(id)
    const card = ToolCard.cases.Suggestion.make({
      content: content("Сирники"),
      photo: Option.none(),
      savedAs: Option.none()
    })
    yield* threads.append(
      home,
      thread,
      ChatMessage.make({
        author: "agent",
        text: "Ось ідея.",
        at: DateTime.makeUnsafe("2027-01-01T10:00:00Z"),
        holdsImported,
        cards: [{ id: cardId, card }]
      })
    )
    return cardId
  })

describe.skipIf(!hasTestDatabase)("Where a Recipe's words came from", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up a Household and a thread", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${home.householdId}, 'Household')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${home.memberId}, ${home.householdId}, ${`subject-${home.memberId}`}, 'Member', 'uk')
        `
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, provider_session_id)
          VALUES (${thread}, ${home.memberId}, ${home.householdId}, ${thread})
        `
      })
    )

    it.effect("keeps an origin per revision, and a later edit never makes outside words clean", () =>
      as(
        Effect.gen(function* () {
          const recipes = yield* RecipeRepository
          const created = yield* recipes.create(content("Борщ")).pipe(by("member"))
          assert.strictEqual(created.origin, "member")
          const chef = yield* recipes.revise(created.id, created.revisionId, content("Борщ зелений")).pipe(by("chef"))
          assert.strictEqual(chef.origin, "chef")
          const outside = yield* recipes
            .revise(created.id, chef.revisionId, content("Борщ з імпорту"))
            .pipe(by("outside"))
          const byHand = yield* recipes.revise(created.id, outside.revisionId, content("Борщ")).pipe(by("member"))
          assert.strictEqual(byHand.origin, "outside")
          assert.deepStrictEqual(
            (yield* recipes.history(created.id)).map((revision) => revision.origin),
            ["member", "chef", "outside", "outside"]
          )
          // Undo brings back the words of the first revision, and they stay outside too.
          const checkpoints = yield* CheckpointRepository
          const turn = yield* checkpoints.open
          const edited = yield* recipes
            .revise(created.id, byHand.revisionId, content("Борщ літній"))
            .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(turn), origin: "member" }))
          yield* checkpoints.close(turn, Option.none())
          yield* checkpoints.undo(turn)
          const undone = yield* recipes.get(edited.id)
          assert.strictEqual(undone.content.title, "Борщ")
          assert.strictEqual(undone.origin, "outside")
        })
      )
    )

    it.effect("counts a revision from before origins were kept as outside", () =>
      as(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const recipes = yield* RecipeRepository
          const created = yield* recipes.create(content("Вареники")).pipe(by("member"))
          // As a revision kept before this change reads. Revisions are append-only otherwise.
          yield* sql`ALTER TABLE recipe_revisions DISABLE TRIGGER recipe_revisions_append_only`
          yield* sql`UPDATE recipe_revisions SET origin = NULL WHERE id = ${created.revisionId}`
          yield* sql`ALTER TABLE recipe_revisions ENABLE TRIGGER recipe_revisions_append_only`
          assert.strictEqual((yield* recipes.get(created.id)).origin, "outside")
          assert.deepStrictEqual(
            (yield* recipes.list({ query: Option.some("Вареники"), limit: 5 })).map((recipe) => recipe.origin),
            ["outside"]
          )
          const byHand = yield* recipes.revise(created.id, created.revisionId, content("Вареники")).pipe(by("member"))
          assert.strictEqual(byHand.origin, "outside")
        })
      )
    )

    it.effect("makes a saved suggestion outside when the reply that showed it read outside text", () =>
      as(
        Effect.gen(function* () {
          const suggestions = yield* SuggestionStore
          const clean = yield* suggested("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6c11", false)
          const marked = yield* suggested("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6c12", true)
          // A Member's tap saves what the chef wrote.
          assert.strictEqual((yield* suggestions.save(home, clean)).recipe.origin, "chef")
          assert.strictEqual((yield* suggestions.save(home, marked)).recipe.origin, "outside")
          // The chef's own save in a marked turn is outside, whatever reply showed the card.
          const again = yield* suggested("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d6c13", false)
          const checkpoints = yield* CheckpointRepository
          const turn = yield* checkpoints.open
          const saved = yield* suggestions.save(home, again, {
            thread: Option.some(thread),
            checkpoint: Option.some(turn),
            origin: "outside"
          })
          yield* checkpoints.close(turn, Option.none())
          assert.strictEqual(saved.recipe.origin, "outside")
        })
      )
    )
  })
})
