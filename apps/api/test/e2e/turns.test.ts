import { assert, describe, layer } from "@effect/vitest"
import {
  AgentEvent,
  ChatHistoryMessage,
  ChatMessageId,
  ChatThread,
  FollowEvent,
  RecipeView,
  SignedInMember
} from "@refood/domain"
import { Deferred, Effect, Exit, Fiber, Schema, Scope, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { randomUUID } from "node:crypto"
import { type Browser, json } from "./support/Browser.ts"
import { databaseClient, freshDatabase, hasTestDatabase } from "./support/Database.ts"
import { startApp } from "./support/E2eApp.ts"
import { callsTool, says, type Script } from "./support/ScriptedModel.ts"
import { E2e, events, importedRecipe, inHousehold, joining, person } from "./support/World.ts"

const newThread = (browser: Browser) =>
  Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) => json(ChatThread, page))

const messagesOf = (browser: Browser, thread: ChatThread) =>
  Effect.flatMap(browser.request("GET", `/api/chat/threads/${thread.id}/messages`), (page) =>
    json(Schema.Array(ChatHistoryMessage), page)
  )

const newMessage = () => ChatMessageId.make(randomUUID())

const path = (thread: ChatThread) => `/api/chat/threads/${thread.id}`

const decoded =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (data: string) =>
    Effect.orDie(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(data))

/** Sends a message and reads its turn as it comes. */
const asking = (browser: Browser, thread: ChatThread, messageId: ChatMessageId, message = "How?") =>
  browser
    .listen("POST", `${path(thread)}/turns`, { json: { messageId, message, locale: "en" } })
    .pipe(Stream.mapEffect(decoded(AgentEvent)))

const following = (browser: Browser, thread: ChatThread) =>
  browser.listen("GET", `${path(thread)}/turn`).pipe(Stream.mapEffect(decoded(FollowEvent)))

const collected = <A>(events: Stream.Stream<A>) => Effect.map(Stream.runCollect(events), (all) => [...all])

const said = (events: readonly FollowEvent[]) => events.flatMap((event) => (event._tag === "Said" ? [event.event] : []))

const stop = (browser: Browser, thread: ChatThread, messageId: ChatMessageId) =>
  browser.request("POST", `${path(thread)}/turn/stop`, { json: { messageId } })

/** The model says the first words, and the rest once the gate opens. */
const halting = (first: string, rest: string, gate: Deferred.Deferred<undefined>): Script =>
  Stream.concat(
    Stream.filter(says(first), (part) => part.type !== "finish"),
    Stream.unwrap(Effect.as(Deferred.await(gate), says(rest)))
  )

/** Reads in the background, and has the first event for which `until` holds when this returns. */
const readingPast = <A>(events: Stream.Stream<A>, until: (event: A) => boolean) =>
  Effect.gen(function* () {
    const past = yield* Deferred.make<undefined>()
    const fiber = yield* Effect.forkScoped(
      collected(Stream.tap(events, (event) => (until(event) ? Deferred.succeed(past, undefined) : Effect.void)))
    )
    yield* Deferred.await(past).pipe(Effect.timeout("10 seconds"))
    return fiber
  })

const hasWords = (event: AgentEvent | FollowEvent) =>
  event._tag === "TextDelta" || (event._tag === "Said" && event.event._tag === "TextDelta")

const runningTurns = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/health"), (page) =>
    Effect.map(json(Schema.Struct({ runningTurns: Schema.Int }), page), (health) => health.runningTurns)
  )

const suggestion = {
  title: "Buttered beets",
  locale: "en",
  servings: 2,
  description: "Sweet beets glazed in butter.",
  prepMinutes: 5,
  cookMinutes: 20,
  totalMinutes: 25,
  equipment: ["saucepan, 2 l"],
  ingredients: [
    { name: "Beetroot", quantity: 400, unit: "g" },
    { name: "Butter", quantity: 20, unit: "g" }
  ],
  steps: [
    {
      title: "Glaze",
      text: "Cook the beetroot in the butter until tender.",
      minutes: 20,
      doneWhen: "A knife goes through easily.",
      uses: [
        { ingredient: "Beetroot", quantity: 400 },
        { ingredient: "Butter", quantity: 20 }
      ]
    }
  ],
  storage: "Keeps two days in the fridge."
}

const saveShown = (model: { readonly streamed: readonly { readonly prompt: string }[] }) =>
  Stream.suspend(() =>
    callsTool("save_suggestion", {
      cardId: /cardId \W*([0-9a-f-]{36})/u.exec(model.streamed.at(-1)?.prompt ?? "")?.[1]
    })
  )

describe.skipIf(!hasTestDatabase)("running turns end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("finishes an answer whose browser went away, with its cards and Undo", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        const gate = yield* Deferred.make<undefined>()
        model.script(callsTool("suggest_recipe", suggestion), saveShown(model), halting("Saved your ", "beets.", gate))
        const id = newMessage()
        const reader = yield* readingPast(asking(browser, thread, id), hasWords)
        yield* Fiber.interrupt(reader)
        assert.strictEqual(yield* runningTurns(browser), 1)

        // Attached anew, it has everything from the first event, and the rest as it comes.
        const again = yield* readingPast(following(browser, thread), hasWords)
        yield* Deferred.succeed(gate, undefined)
        const followed = yield* Fiber.join(again)
        assert.deepStrictEqual(
          followed[0],
          FollowEvent.cases.Running.make({ messageId: id, message: "How?", photos: [] })
        )
        const turn = said(followed)
        assert.strictEqual(turn.filter((event) => event._tag === "Card").length, 1)
        assert.strictEqual(
          turn.flatMap((event) => (event._tag === "TextDelta" ? [event.text] : [])).join(""),
          "Saved your beets."
        )
        assert.deepStrictEqual(
          turn.slice(-2).map((event) => event._tag),
          ["Checkpoint", "Done"]
        )

        assert.deepStrictEqual(yield* collected(following(browser, thread)), [FollowEvent.cases.Idle.make({})])
        assert.strictEqual(yield* runningTurns(browser), 0)
        const [asked, reply, ...more] = yield* messagesOf(browser, thread)
        assert.deepStrictEqual(more, [])
        assert.strictEqual(asked?.id, id)
        assert.strictEqual(reply?.text, "Saved your beets.")
        assert.strictEqual(reply?.cards.length, 1)
        assert.deepStrictEqual(
          reply?.changes.map((change) => [change.of._tag, change.standing]),
          [
            ["Turn", "ready"],
            ["Save", "ready"]
          ]
        )
      })
    )

    it.effect("gives two readers of a shared chat the whole answer, and nobody else any of it", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(olena, person("Taras"))
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const thread = yield* newThread(olena)
        const gate = yield* Deferred.make<undefined>()
        model.script(halting("First, ", "boil them.", gate))
        const id = newMessage()
        const asker = yield* readingPast(asking(olena, thread, id), hasWords)
        const refusedBoth = Effect.forEach([taras, stranger], (browser) =>
          Effect.map(browser.request("GET", `${path(thread)}/turn`), (page) => page.status)
        )
        assert.deepStrictEqual(yield* refusedBoth, [404, 404])

        const share = (shared: boolean) => olena.request("PUT", `${path(thread)}/sharing`, { json: { shared } })
        yield* share(true)
        const second = yield* readingPast(following(olena, thread), hasWords)
        const theirs = yield* readingPast(following(taras, thread), hasWords)
        assert.strictEqual((yield* stranger.request("GET", `${path(thread)}/turn`)).status, 404)
        // Reading is not writing: a reader neither stops the answer nor sends into the chat.
        for (const browser of [taras, stranger]) {
          assert.strictEqual((yield* stop(browser, thread, id)).status, 404)
          assert.deepStrictEqual(yield* collected(asking(browser, thread, id)), [
            AgentEvent.cases.Failed.make({ reason: "threadNotFound" })
          ])
          assert.strictEqual((yield* browser.request("DELETE", path(thread))).status, 404)
        }

        // No longer shared, the other Member hears nothing further.
        yield* share(false)
        assert.notInclude(
          said(yield* Fiber.join(theirs)).map((event) => event._tag),
          "Done"
        )
        yield* share(true)
        const returned = yield* readingPast(following(taras, thread), hasWords)
        yield* Deferred.succeed(gate, undefined)
        const whole = yield* Fiber.join(asker)
        assert.strictEqual(whole.at(-1)?._tag, "Done")
        assert.deepStrictEqual(said(yield* Fiber.join(second)), whole)
        assert.deepStrictEqual(said(yield* Fiber.join(returned)), whole)
      })
    )

    it.effect("stops an answer for every reader when its owner says so, and keeps what was said", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        const halted = yield* Deferred.make<undefined>()
        model.script(
          halting("First, boil", "", yield* Deferred.make<undefined>()).pipe(
            Stream.ensuring(Deferred.succeed(halted, undefined))
          )
        )
        const id = newMessage()
        const readers = [
          yield* readingPast(
            Stream.map(asking(browser, thread, id), (event) => FollowEvent.cases.Said.make({ event })),
            hasWords
          ),
          yield* readingPast(following(browser, thread), hasWords)
        ]
        // A Stop that arrives late, for an answer before this one, stops nothing.
        assert.strictEqual((yield* stop(browser, thread, newMessage())).status, 204)
        assert.strictEqual(yield* runningTurns(browser), 1)
        assert.strictEqual((yield* stop(browser, thread, id)).status, 204)
        yield* Deferred.await(halted).pipe(Effect.timeout("5 seconds"))
        for (const reader of readers) assert.strictEqual(said(yield* Fiber.join(reader)).at(-1)?._tag, "Stopped")
        // It was kept before the Stop was answered.
        assert.deepStrictEqual(
          (yield* messagesOf(browser, thread)).map((message) => message.text),
          ["How?", "First, boil …"]
        )
        model.script(says("Fine."))
        assert.strictEqual((yield* collected(asking(browser, thread, newMessage()))).at(-1)?._tag, "Done")
      })
    )

    it.effect("makes one turn of a message sent again, during its answer and after it", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        const gate = yield* Deferred.make<undefined>()
        const before = model.streamed.length
        model.script(halting("First, ", "boil them.", gate))
        const id = newMessage()
        const both = yield* Effect.all(
          [readingPast(asking(browser, thread, id), hasWords), readingPast(asking(browser, thread, id), hasWords)],
          { concurrency: 2 }
        )
        assert.deepStrictEqual(yield* collected(asking(browser, thread, newMessage(), "And then?")), [
          AgentEvent.cases.Failed.make({ reason: "threadBusy" })
        ])
        yield* Deferred.succeed(gate, undefined)
        const [first, second] = [yield* Fiber.join(both[0]), yield* Fiber.join(both[1])]
        assert.deepStrictEqual(first, second)
        assert.deepStrictEqual(yield* collected(asking(browser, thread, id)), [
          AgentEvent.cases.Failed.make({ reason: "messageRepeated" })
        ])
        assert.strictEqual(model.streamed.length, before + 1)
        assert.deepStrictEqual(
          (yield* messagesOf(browser, thread)).map((message) => message.text),
          ["How?", "First, boil them."]
        )
      })
    )

    it.effect("keeps a Member's share taken by an answer nobody reads, until it is over", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const gate = yield* Deferred.make<undefined>()
        const never = yield* Deferred.make<undefined>()
        const [finishing, stopping, third] = [
          yield* newThread(browser),
          yield* newThread(browser),
          yield* newThread(browser)
        ]
        const ids = [newMessage(), newMessage()] as const
        for (const [thread, id, until] of [
          [finishing, ids[0], gate],
          [stopping, ids[1], never]
        ] as const) {
          model.script(halting("So, ", "there.", until))
          yield* Fiber.interrupt(yield* readingPast(asking(browser, thread, id), hasWords))
        }
        const refused = [AgentEvent.cases.Failed.make({ reason: "turnsRunning" })]
        assert.deepStrictEqual(yield* collected(asking(browser, third, newMessage())), refused)

        const reader = yield* readingPast(following(browser, finishing), hasWords)
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(reader)
        model.script(says("One."))
        assert.strictEqual((yield* collected(asking(browser, third, newMessage()))).at(-1)?._tag, "Done")
        yield* stop(browser, stopping, ids[1])
        assert.strictEqual(yield* runningTurns(browser), 0)
      })
    )

    it.effect("ends the answer of a chat that is deleted, before it goes", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        model.script(halting("First, ", "", yield* Deferred.make<undefined>()))
        const reader = yield* readingPast(asking(browser, thread, newMessage()), hasWords)
        assert.strictEqual((yield* browser.request("DELETE", path(thread))).status, 204)
        assert.strictEqual((yield* Fiber.join(reader)).at(-1)?._tag, "Stopped")
        assert.strictEqual(yield* runningTurns(browser), 0)
        assert.strictEqual((yield* browser.request("GET", `${path(thread)}/turn`)).status, 404)
      })
    )

    it.effect("stops the answers of a removed Member, and closes the ones they were reading", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(olena, person("Taras"))
        const { id: tarasId } = yield* json(SignedInMember, yield* taras.request("GET", "/api/auth/me"))
        const gate = yield* Deferred.make<undefined>()
        const shared = yield* newThread(olena)
        yield* olena.request("PUT", `${path(shared)}/sharing`, { json: { shared: true } })
        model.script(halting("First, ", "boil them.", gate))
        const asker = yield* readingPast(asking(olena, shared, newMessage()), hasWords)
        const reader = yield* readingPast(following(taras, shared), hasWords)
        model.script(halting("So, ", "there.", yield* Deferred.make<undefined>()))
        const own = yield* readingPast(asking(taras, yield* newThread(taras), newMessage()), hasWords)
        assert.strictEqual(yield* runningTurns(olena), 2)

        assert.strictEqual((yield* olena.request("DELETE", `/api/households/current/members/${tarasId}`)).status, 204)
        assert.strictEqual(yield* runningTurns(olena), 1)
        assert.notInclude(
          (yield* Fiber.join(own)).map((event) => event._tag),
          "Done"
        )
        assert.notInclude(
          said(yield* Fiber.join(reader)).map((event) => event._tag),
          "Done"
        )
        // The one who stays hears their own answer to the end.
        yield* Deferred.succeed(gate, undefined)
        assert.strictEqual((yield* Fiber.join(asker)).at(-1)?._tag, "Done")
      }).pipe(Effect.timeout("20 seconds"))
    )

    it.effect("applies a tapped change whose browser went away, once", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* importedRecipe(browser, model)
        const thread = yield* newThread(browser)
        model.script(
          callsTool("get_recipe", { id: recipe.id }),
          callsTool("delete_recipe", { id: recipe.id, version: recipe.version }),
          says("Tap to delete it.")
        )
        const answered = yield* collected(asking(browser, thread, newMessage(), "Read the salad, then delete it"))
        const proposal = answered.find((event) => event._tag === "Proposal")
        const tap = browser.request("POST", "/api/chat/actions", {
          json: { ...proposal?.action, cardId: proposal?.cardId }
        })
        const tapped = yield* Effect.forkChild(tap)
        const applied = Effect.map(messagesOf(browser, thread), (messages) =>
          messages.flatMap(({ cards }) => cards.flatMap(({ card }) => (card._tag === "Proposal" ? [card.state] : [])))
        )
        yield* applied.pipe(Effect.repeat({ until: ([state]) => state === "applied" }), Effect.timeout("10 seconds"))
        yield* Fiber.interrupt(tapped)
        const settled = yield* messagesOf(browser, thread).pipe(
          Effect.repeat({ until: (messages) => messages.every((message) => message.applying.length === 0) }),
          Effect.timeout("10 seconds")
        )
        assert.deepStrictEqual(
          settled.flatMap((message) => message.changes.map((change) => change.of._tag)),
          ["Applied"]
        )
        assert.deepStrictEqual(yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes")), [])
        assert.deepStrictEqual((yield* events(AgentEvent, yield* tap)).at(-1)?._tag, "Failed")
      })
    )

    it.effect("keeps what was said so far when the api stops", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* freshDatabase
        const scope = yield* Scope.make()
        const app = yield* startApp({ databaseUrl }).pipe(Scope.provide(scope))
        const { browser } = yield* inHousehold(person("Olena"), "Kovals").pipe(Effect.provideService(E2e, app))
        const thread = yield* newThread(browser)
        app.model.script(halting("First, boil", "", yield* Deferred.make<undefined>()))
        yield* Fiber.interrupt(yield* readingPast(asking(browser, thread, newMessage()), hasWords))
        yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("15 seconds"))
        const kept = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          return yield* sql<{ text: string }>`SELECT text FROM chat_messages ORDER BY position`
        }).pipe(Effect.provide(databaseClient(databaseUrl)))
        assert.deepStrictEqual(
          kept.map((row) => row.text),
          ["How?", "First, boil …"]
        )
      })
    )
  })
})
