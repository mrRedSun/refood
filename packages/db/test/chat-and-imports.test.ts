import { assert, describe, layer } from "@effect/vitest"
import {
  ChatCardId,
  type RecipeImage,
  MediaId,
  ChatMessage,
  ChatMessageId,
  ChatThreadId,
  ChatThreadStore,
  HouseholdContextSource,
  HouseholdId,
  ImportJobId,
  ImportSource,
  ImportStage,
  MemberId,
  RecipeContent,
  SilpoClientStore,
  ToolCard
} from "@refood/domain"
import { DateTime, Deferred, Duration, Effect, Fiber, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  ChatThreadRepository,
  CheckpointRepository,
  CheckpointRepositoryLive,
  ChatThreadRepositoryLive,
  ChatThreadStoreLive,
  HouseholdContextSourceLive,
  HouseholdScope,
  type ImportRunner,
  ImportJobStore,
  ImportJobStoreLive,
  RecipeRepository,
  RecipeRepositoryLive,
  SilpoAuthAttemptRepository,
  SilpoAuthAttemptRepositoryLive,
  SilpoClientStoreLive,
  SuggestionStore,
  SuggestionStoreLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const elsewhere = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a02")
const olia = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a11"), householdId: home }
const taras = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a12"), householdId: home }
const stranger = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a13"), householdId: elsewhere }

const soup = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home'), (${elsewhere}, 'Elsewhere')`
  for (const [member, name] of [
    [olia, "Оля"],
    [taras, "Тарас"],
    [stranger, "Stranger"]
  ] as const) {
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${member.memberId}, ${member.householdId}, ${`subject-${member.memberId}`}, ${name}, 'uk')
    `
  }
})

const said = (text: string, author: "member" | "agent" = "member", holdsImported = false) =>
  Effect.map(DateTime.now, (at) => ChatMessage.make({ author, text, at, holdsImported, cards: [] }))

const saveSoup = (scope: typeof olia) =>
  Effect.flatMap(RecipeRepository, (recipes) => recipes.create(soup)).pipe(
    Effect.map((recipe) => recipe.id),
    Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }),
    Effect.provide(RecipeRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, scope))))
  )

const job = (id: string) => ImportJobId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3b${id}`)

const startJob = (id: ImportJobId, runner: ImportRunner = "api") =>
  Effect.flatMap(ImportJobStore, (jobs) =>
    jobs.create({
      id,
      householdId: home,
      requestedBy: olia.memberId,
      source: ImportSource.cases.Text.make({ text: "Борщ: буряк, капуста" }),
      runner
    })
  )

describe.skipIf(!hasTestDatabase)("chat threads, ImportJobs, Household context and Silpo authorizations", () => {
  layer(
    Layer.mergeAll(
      ChatThreadStoreLive,
      ChatThreadRepositoryLive,
      HouseholdContextSourceLive,
      ImportJobStoreLive,
      SilpoAuthAttemptRepositoryLive,
      SilpoClientStoreLive,
      SuggestionStoreLive
    ).pipe(Layer.provideMerge(TestDatabase))
  )((it) => {
    it.effect("set up two Households", () => seed)

    it.effect("keep a thread to its Member until they share it, and always to its Household", () =>
      Effect.gen(function* () {
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const thread = yield* threads.createNew(olia)
        yield* store.append(olia, thread.id, yield* said("Що  приготувати\nна вечерю?"))
        yield* store.append(olia, thread.id, yield* said("Борщ.", "agent", true))

        const listed = yield* threads.list(olia)
        assert.deepStrictEqual(
          listed.map((found) => found.title),
          [Option.some("Що приготувати на вечерю?")]
        )
        for (const viewer of [taras, stranger]) {
          assert.deepStrictEqual(yield* threads.list(viewer), [])
          assert.strictEqual((yield* Effect.flip(threads.get(viewer, thread.id)))._tag, "ChatThreadNotFound")
          assert.strictEqual((yield* Effect.flip(threads.messages(viewer, thread.id, 10)))._tag, "ChatThreadNotFound")
          assert.strictEqual(
            (yield* Effect.flip(threads.setShared(viewer, thread.id, true)))._tag,
            "ChatThreadNotFound"
          )
          assert.strictEqual(
            (yield* Effect.flip(store.append(viewer, thread.id, yield* said("Привіт"))))._tag,
            "ChatThreadNotFound"
          )
        }

        assert.isTrue((yield* threads.setShared(olia, thread.id, true)).sharedWithHousehold)
        const messages = yield* threads.messages(taras, thread.id, 10)
        // The mark on a reply that held imported content is stored, so later turns stay marked.
        assert.deepStrictEqual(
          messages.map((message) => [message.author, message.holdsImported]),
          [
            ["member", false],
            ["agent", true]
          ]
        )
        assert.deepStrictEqual(
          (yield* store.recent(olia, thread.id, 1)).map((message) => message.text),
          ["Борщ."]
        )
        // Sharing lets the Household read, never write or unshare.
        assert.strictEqual(
          (yield* Effect.flip(store.append(taras, thread.id, yield* said("І я"))))._tag,
          "ChatThreadNotFound"
        )
        assert.strictEqual((yield* Effect.flip(threads.setShared(taras, thread.id, false)))._tag, "ChatThreadNotFound")
        assert.strictEqual((yield* Effect.flip(threads.get(stranger, thread.id)))._tag, "ChatThreadNotFound")
      })
    )

    it.effect("keep a message once, however often and at once it is sent", () =>
      Effect.gen(function* () {
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const [thread, other] = [yield* threads.createNew(olia), yield* threads.createNew(olia)]
        const id = ChatMessageId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5d01")
        const message = { ...(yield* said("Що на вечерю?")), id }
        const sent = yield* Effect.all(
          Array.from({ length: 4 }, () =>
            store.append(olia, thread.id, message).pipe(
              Effect.as("kept"),
              Effect.catchTag("ChatMessageRepeated", () => Effect.succeed("repeated"))
            )
          ),
          { concurrency: 4 }
        )
        assert.deepStrictEqual(sent.toSorted(), ["kept", "repeated", "repeated", "repeated"])
        assert.deepStrictEqual(
          (yield* threads.messages(olia, thread.id, 10)).map((found) => found.id),
          [id]
        )
        assert.isTrue(yield* threads.holdsMessage(olia, thread.id, id))
        assert.isFalse(yield* threads.holdsMessage(olia, other.id, id))
        assert.strictEqual(
          (yield* Effect.flip(threads.holdsMessage(stranger, thread.id, id)))._tag,
          "ChatThreadNotFound"
        )
      })
    )

    it.effect("keep one thread per outside conversation until it is reset", () =>
      Effect.gen(function* () {
        const threads = yield* ChatThreadRepository
        const first = yield* threads.forConversation(olia, "chat:1")
        assert.strictEqual((yield* threads.forConversation(olia, "chat:1")).id, first.id)
        assert.notStrictEqual((yield* threads.forConversation(taras, "chat:1")).id, first.id)
        yield* threads.resetConversation(taras, "chat:1")
        assert.strictEqual((yield* threads.forConversation(olia, "chat:1")).id, first.id)
        yield* threads.resetConversation(olia, "chat:1")
        assert.notStrictEqual((yield* threads.forConversation(olia, "chat:1")).id, first.id)
        assert.strictEqual((yield* Effect.flip(threads.get(olia, first.id)))._tag, "ChatThreadNotFound")
      })
    )

    it.effect("refuse a thread stored for someone else", () =>
      Effect.gen(function* () {
        const store = yield* ChatThreadStore
        const thread = {
          id: ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a31"),
          memberId: olia.memberId,
          householdId: home,
          title: Option.none(),
          sharedWithHousehold: false,
          createdAt: yield* DateTime.now
        }
        assert.strictEqual((yield* Effect.flip(store.create(taras, thread)))._tag, "ChatStoreUnavailable")
        yield* store.create(olia, thread)
        assert.strictEqual((yield* store.get(olia, thread.id)).id, thread.id)
      })
    )

    it.effect("load a Household's context with only the viewer's own private data", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const source = yield* HouseholdContextSource
        yield* sql`
          INSERT INTO kitchen_notes (id, household_id, text, author_id)
          VALUES
            (gen_random_uuid(), ${home}, 'Без кінзи', ${olia.memberId}),
            (gen_random_uuid(), ${elsewhere}, 'Їхня нотатка', ${stranger.memberId})
        `
        const body = JSON.stringify({ sex: "female", ageYears: 30, weightKg: 60, heightCm: 165, activity: "moderate" })
        yield* sql`
          INSERT INTO member_private (member_id, body)
          VALUES (${olia.memberId}, ${body}::jsonb), (${stranger.memberId}, ${body}::jsonb)
        `
        const mine = yield* source.load(olia)
        assert.deepStrictEqual(
          mine.notes.map((note) => note.text),
          ["Без кінзи"]
        )
        assert.deepStrictEqual(
          mine.members.map((member) => member.displayName),
          ["Оля", "Тарас"]
        )
        assert.strictEqual(Option.getOrThrow(mine.own).memberId, olia.memberId)

        // Another Member of the Household never sees that there is body data at all.
        const theirs = yield* source.load(taras)
        assert.isTrue(Option.isNone(theirs.own))
        assert.isFalse(JSON.stringify(theirs).includes("weightKg"))
        // A viewer named with a Household that is not theirs gets no private data through it.
        assert.isTrue(Option.isNone((yield* source.load({ ...stranger, householdId: home })).own))
      })
    )

    it.effect("keep an ImportJob's latest stage and draft, for its Household only", () =>
      Effect.gen(function* () {
        const jobs = yield* ImportJobStore
        const id = job("01")
        yield* startJob(id)
        yield* jobs.record(home, id, ImportStage.cases.Extracting.make({}), Option.none())
        assert.strictEqual(Option.getOrThrow(yield* jobs.get(home, id)).stage._tag, "Extracting")
        assert.isTrue(Option.isNone(yield* jobs.get(elsewhere, id)))
        yield* jobs.record(elsewhere, id, ImportStage.cases.Failed.make({ reason: "cancelled" }), Option.none())
        assert.isFalse(yield* jobs.complete(elsewhere, id, saveSoup(stranger)))

        const waiting = ImportStage.cases.NeedsInput.make({ ask: "enterServings" })
        yield* jobs.record(home, id, waiting, Option.some({ title: "Борщ" }))
        // It has ended: a late cancel changes nothing.
        yield* jobs.record(home, id, ImportStage.cases.Failed.make({ reason: "cancelled" }), Option.none())
        const found = Option.getOrThrow(yield* jobs.get(home, id))
        assert.deepStrictEqual([found.stage, found.draft], [waiting, Option.some({ title: "Борщ" })])
      })
    )

    it.effect("complete an ImportJob with one Recipe, however often it is asked", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const jobs = yield* ImportJobStore
        const id = job("02")
        yield* startJob(id)
        const completed = yield* Effect.all(
          [jobs.complete(home, id, saveSoup(olia)), jobs.complete(home, id, saveSoup(olia))],
          { concurrency: 2 }
        )
        assert.deepStrictEqual([...completed].sort(), [false, true])
        const found = Option.getOrThrow(yield* jobs.get(home, id))
        assert.deepStrictEqual([found.stage._tag, found.draft], ["Completed", Option.none()])
        // The Recipe and its first RecipeRevision, by the Member who asked.
        const revisions = yield* sql`
          SELECT r.id, v.number, v.author_id FROM recipes r JOIN recipe_revisions v ON v.recipe_id = r.id
          WHERE r.household_id = ${home}
        `
        assert.deepStrictEqual(revisions, [
          { id: Option.getOrThrow(found.recipeId), number: 1, author_id: olia.memberId }
        ])
      })
    )

    it.effect("fail the jobs an earlier run of one process left running, and no others", () =>
      Effect.gen(function* () {
        const jobs = yield* ImportJobStore
        const id = job("03")
        const bots = job("04")
        yield* startJob(id)
        yield* startJob(bots, "bot")
        assert.strictEqual(yield* jobs.failUnfinished("api"), 1)
        assert.strictEqual(Option.getOrThrow(yield* jobs.get(home, bots)).stage._tag, "Validating")
        assert.deepStrictEqual(
          Option.getOrThrow(yield* jobs.get(home, id)).stage,
          ImportStage.cases.Failed.make({ reason: "cancelled" })
        )
        assert.strictEqual(Option.getOrThrow(yield* jobs.get(home, job("01"))).stage._tag, "NeedsInput")
        assert.strictEqual(yield* jobs.failUnfinished("api"), 0)
        assert.strictEqual(yield* jobs.failUnfinished("bot"), 1)
      })
    )

    it.effect("hand a Silpo authorization once, to the session that started it, in time", () =>
      Effect.gen(function* () {
        const attempts = yield* SilpoAuthAttemptRepository
        const now = yield* DateTime.now
        const attempt = {
          stateHash: "state-1",
          sessionHash: "session-olia",
          memberId: olia.memberId,
          householdId: home,
          issuer: "https://issuer.test",
          clientId: "client",
          codeVerifier: "v".repeat(43),
          returnTo: "/profile",
          expiresAt: DateTime.addDuration(now, Duration.minutes(10))
        }
        yield* attempts.save(attempt)
        yield* attempts.save({ ...attempt, stateHash: "state-2", expiresAt: now })
        assert.isTrue(Option.isNone(yield* attempts.take("state-1", "session-taras", now)))
        assert.isTrue(Option.isNone(yield* attempts.take("state-2", "session-olia", now)))
        assert.deepStrictEqual(yield* attempts.take("state-1", "session-olia", now), Option.some(attempt))
        assert.isTrue(Option.isNone(yield* attempts.take("state-1", "session-olia", now)))
      })
    )

    it.effect("keep the first client registration at an issuer", () =>
      Effect.gen(function* () {
        const clients = yield* SilpoClientStore
        const issuer = "https://issuer.test"
        assert.isTrue(Option.isNone(yield* clients.get(issuer)))
        assert.strictEqual((yield* clients.saveIfAbsent({ issuer, clientId: "first" })).clientId, "first")
        assert.strictEqual((yield* clients.saveIfAbsent({ issuer, clientId: "second" })).clientId, "first")
      })
    )

    it.effect("keep a reply's cards with it, and save a suggestion once until it is undone", () =>
      Effect.gen(function* () {
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const suggestions = yield* SuggestionStore
        const thread = yield* threads.createNew(olia)
        const card = {
          id: ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c01"),
          card: ToolCard.cases.Suggestion.make({ content: soup, photo: Option.none(), savedAs: Option.none() })
        }
        const note = {
          id: ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02"),
          card: ToolCard.cases.ImportJob.make({ jobId: job("71") })
        }
        // Shown before the reply ends, so it can be saved at once.
        yield* store.showCard(olia, thread.id, card)
        assert.strictEqual((yield* Effect.flip(store.showCard(taras, thread.id, card)))._tag, "ChatThreadNotFound")
        const first = yield* suggestions.save(olia, card.id)
        assert.deepStrictEqual(first.recipe.content, soup)
        yield* store.append(
          olia,
          thread.id,
          ChatMessage.make({
            author: "agent",
            text: "Ось.",
            at: yield* DateTime.now,
            holdsImported: false,
            cards: [card, note]
          })
        )

        const [reply] = yield* threads.messages(olia, thread.id, 10)
        assert.deepStrictEqual(
          reply?.cards.map((shown) => shown.id),
          [card.id, note.id]
        )
        const shown = reply?.cards[0]?.card
        assert.deepStrictEqual(shown?._tag === "Suggestion" ? shown.savedAs : null, Option.some(first.recipe.id))

        assert.strictEqual((yield* suggestions.save(olia, card.id)).recipe.id, first.recipe.id)
        for (const viewer of [taras, stranger]) {
          assert.strictEqual((yield* Effect.flip(suggestions.save(viewer, card.id)))._tag, "SuggestionNotFound")
        }
        assert.strictEqual((yield* Effect.flip(suggestions.save(olia, note.id)))._tag, "SuggestionNotFound")

        const checkpoints = yield* CheckpointRepository
        yield* checkpoints.undo(Option.getOrThrow(first.checkpointId))
        const [undone] = yield* threads.messages(olia, thread.id, 10)
        const after = undone?.cards[0]?.card
        assert.deepStrictEqual(after?._tag === "Suggestion" ? after.savedAs : null, Option.none())
        assert.notStrictEqual((yield* suggestions.save(olia, card.id)).recipe.id, first.recipe.id)
      }).pipe(Effect.provide(CheckpointRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, olia)))))
    )

    it.effect("give a suggestion saved before its photo arrived that photo, inside the same save", () =>
      Effect.gen(function* () {
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const suggestions = yield* SuggestionStore
        const checkpoints = yield* CheckpointRepository
        const thread = yield* threads.createNew(olia)
        const content = ToolCard.cases.Suggestion.make({ content: soup, photo: Option.none(), savedAs: Option.none() })
        const card = { id: ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c03"), card: content }
        const photo: RecipeImage = {
          mediaId: MediaId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c04"),
          source: "openverse",
          license: "CC0",
          sourceUrl: Option.none(),
          author: Option.none()
        }
        yield* store.showCard(olia, thread.id, card)
        const saved = yield* suggestions.save(olia, card.id)
        yield* store.showCard(olia, thread.id, { id: card.id, card: { ...content, photo: Option.some(photo) } })

        const after = yield* suggestions.save(olia, card.id)
        assert.strictEqual(after.recipe.revisionNumber, 2)
        assert.deepStrictEqual(after.recipe.image, Option.some(photo))
        // One Undo still takes back the whole save.
        yield* checkpoints.undo(Option.getOrThrow(saved.checkpointId))
        const again = yield* suggestions.save(olia, card.id)
        assert.notStrictEqual(again.recipe.id, saved.recipe.id)
      }).pipe(Effect.provide(CheckpointRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, olia)))))
    )

    it.effect("leave a Recipe edited while its late photo was being attached, and close the save again", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const suggestions = yield* SuggestionStore
        const recipes = yield* RecipeRepository
        const thread = yield* threads.createNew(olia)
        const content = ToolCard.cases.Suggestion.make({ content: soup, photo: Option.none(), savedAs: Option.none() })
        const card = { id: ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c05"), card: content }
        const photo: RecipeImage = {
          mediaId: MediaId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c06"),
          source: "openverse",
          license: "CC0",
          sourceUrl: Option.none(),
          author: Option.none()
        }
        yield* store.showCard(olia, thread.id, card)
        const saved = yield* suggestions.save(olia, card.id)

        // The Member's edit holds the Recipe's row until the card has read the first revision.
        const edited = yield* Deferred.make<boolean>()
        const commit = yield* Deferred.make<boolean>()
        const editing = yield* Effect.forkChild(
          sql.withTransaction(
            recipes
              .revise(saved.recipe.id, saved.recipe.revisionId, { ...soup, title: "My soup" })
              .pipe(
                Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }),
                Effect.andThen(Deferred.succeed(edited, true)),
                Effect.andThen(Deferred.await(commit))
              )
          )
        )
        yield* Deferred.await(edited)
        const showing = yield* Effect.forkChild(
          store.showCard(olia, thread.id, { id: card.id, card: { ...content, photo: Option.some(photo) } })
        )
        // Wait, in real time, until the card's write waits for that row.
        let waiting = 0
        while (waiting === 0) {
          const rows = yield* sql<{ waiting: number }>`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`
          waiting = rows[0]?.waiting ?? 0
        }
        yield* Deferred.succeed(commit, true)
        yield* Fiber.join(editing)
        yield* Fiber.join(showing)

        const after = yield* recipes.get(saved.recipe.id)
        assert.strictEqual(after.content.title, "My soup")
        assert.deepStrictEqual(after.image, Option.none())
        const states = yield* sql<{ state: string }>`
          SELECT state FROM agent_checkpoints WHERE id = ${Option.getOrThrow(saved.checkpointId)}
        `
        assert.strictEqual(states[0]?.state, "Closed")
      }).pipe(Effect.provide(RecipeRepositoryLive.pipe(Layer.provide(Layer.succeed(HouseholdScope, olia)))))
    )
  })
})
