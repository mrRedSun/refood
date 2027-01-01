import { assert, describe, layer } from "@effect/vitest"
import {
  ChatCardId,
  ChatMessage,
  ChatThreadId,
  ChatThreadStore,
  HouseholdId,
  MemberId,
  RecipeContent,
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
  RecipeRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a12")
}
const thread = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5c01")
const proposalCard = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5c51")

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

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive, ChatThreadStoreLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

/** A turn that renames a new Recipe in a checkpoint of its own, closed. */
const renamedInTurn = (title: string) =>
  Effect.gen(function* () {
    const recipes = yield* RecipeRepository
    const checkpoints = yield* CheckpointRepository
    const created = yield* recipes
      .create(content(title))
      .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
    const turn = yield* checkpoints.open
    const revised = yield* recipes
      .revise(created.id, created.revisionId, content(`${title} зелений`))
      .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(turn), origin: "chef" }))
    yield* checkpoints.close(turn, Option.none())
    return { turn, recipe: revised }
  })

const reply = (changes: ChatMessage["changes"]) =>
  ChatMessage.make({
    author: "agent",
    text: "Готово.",
    at: DateTime.makeUnsafe("2027-01-01T10:00:00Z"),
    holdsImported: false,
    cards: [],
    changes
  })

describe.skipIf(!hasTestDatabase)("Undo kept with a chat", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households and a thread", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        for (const who of [home, neighbour]) {
          yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
          `
        }
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, provider_session_id)
          VALUES (${thread}, ${home.memberId}, ${home.householdId}, ${thread})
        `
      })
    )

    it.effect("keeps a reply's checkpoint and a tapped proposal's, and reads them back", () =>
      as(
        home,
        Effect.gen(function* () {
          const threads = yield* ChatThreadStore
          const { turn } = yield* renamedInTurn("Борщ")
          const tapped = yield* renamedInTurn("Вареники")
          const proposal = ToolCard.cases.Proposal.make({
            action: { tool: "delete_recipe", input: {} },
            state: "waiting"
          })
          yield* threads.append(home, thread, reply([{ checkpointId: turn, of: { _tag: "Turn" } }]))
          yield* threads.append(home, thread, { ...reply([]), cards: [{ id: proposalCard, card: proposal }] })
          // Another Member's call cannot mark the owner's card.
          yield* threads.recordApplied(neighbour, [proposalCard], turn)
          yield* threads.recordApplied(home, [proposalCard], tapped.turn)

          const [first, second] = yield* threads.recent(home, thread, 10)
          assert.deepStrictEqual(first?.changes, [{ checkpointId: turn, of: { _tag: "Turn" } }])
          assert.deepStrictEqual(second?.changes, [
            { checkpointId: tapped.turn, of: { _tag: "Applied", cardId: proposalCard } }
          ])
        })
      )
    )

    it.effect("says whether each Undo would go through now", () =>
      as(
        home,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const recipes = yield* RecipeRepository
          const checkpoints = yield* CheckpointRepository
          const ready = yield* renamedInTurn("Сирники")
          const undone = yield* renamedInTurn("Голубці")
          yield* checkpoints.undo(undone.turn)
          const changed = yield* renamedInTurn("Деруни")
          yield* recipes
            .revise(changed.recipe.id, changed.recipe.revisionId, content("Деруни з грибами"))
            .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
          const old = yield* renamedInTurn("Пампушки")
          yield* sql`UPDATE agent_checkpoints SET closed_at = now() - interval '30 days' WHERE id = ${old.turn}`
          const open = yield* checkpoints.open
          // One of another Household's, which a history of this one never names.
          const theirs = yield* checkpoints.open
          yield* sql`UPDATE agent_checkpoints SET household_id = ${neighbour.householdId} WHERE id = ${theirs}`

          const standings = yield* checkpoints.standings([
            ready.turn,
            undone.turn,
            changed.turn,
            old.turn,
            open,
            theirs
          ])
          assert.strictEqual(standings.size, 5)
          assert.strictEqual(standings.get(ready.turn), "ready")
          assert.strictEqual(standings.get(undone.turn), "undone")
          assert.strictEqual(standings.get(changed.turn), "changedSince")
          assert.strictEqual(standings.get(old.turn), "expired")
          assert.strictEqual(standings.get(open), "ready")
          // Another Household's checkpoint is not told.
          assert.isFalse(standings.has(theirs))
          assert.strictEqual((yield* checkpoints.standings([])).size, 0)
        })
      )
    )
  })
})
