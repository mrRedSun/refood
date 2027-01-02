import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatMessageId, ChatThread, PushAvailability, SignedInMember } from "@refood/domain"
import { Deferred, Duration, Effect, Fiber, Schema, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { newPushKey, type PushBrowser, pushBrowser, pushServices } from "../support/FakePush.ts"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { seenWithin } from "./support/E2eApp.ts"
import { says, type Script } from "./support/ScriptedModel.ts"
import { E2e, inHousehold, joining, person, signIn } from "./support/World.ts"

const services = pushServices((url) => {
  const name = url.split("/").at(-1) ?? ""
  if (name.startsWith("hangs")) return Effect.never
  if (name.startsWith("gone")) return Effect.succeed(new Response(null, { status: 410 }))
  return Effect.succeed(new Response(null, { status: 201 }))
})

const subscribing = (browser: Browser, { subscription }: PushBrowser) =>
  Effect.map(browser.request("PUT", "/api/push/subscription", { json: subscription }), ({ status }) => status)

const newThread = (browser: Browser) =>
  Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) => json(ChatThread, page))

const decoded = Schema.decodeUnknownEffect(Schema.fromJsonString(AgentEvent))

const asking = (browser: Browser, thread: ChatThread, message = "How?") =>
  browser
    .listen("POST", `/api/chat/threads/${thread.id}/turns`, {
      json: { messageId: ChatMessageId.make(randomUUID()), message, locale: "en" }
    })
    .pipe(Stream.mapEffect((data) => Effect.orDie(decoded(data))))

const seen = (browser: Browser, thread: ChatThread) =>
  browser.request("POST", "/api/push/answer-seen", { json: { threadId: thread.id } })

const gated = (gate: Deferred.Deferred<undefined>): Script =>
  Stream.concat(
    Stream.filter(says("First, "), (part) => part.type !== "finish"),
    Stream.unwrap(Effect.as(Deferred.await(gate), says("boil them.")))
  )

/** Asks, and leaves as soon as the first words are there. The answer goes on until the gate opens. */
const askingAndLeaving = (browser: Browser, thread: ChatThread, message?: string) =>
  asking(browser, thread, message).pipe(
    Stream.takeUntil((event) => event._tag === "TextDelta"),
    Stream.runDrain,
    Effect.timeout("10 seconds")
  )

/** Past the time a page has to say that it showed the answer, and the sending after it. */
const afterwards = Effect.sleep(Duration.sum(seenWithin, Duration.millis(700)))

const E2eWithPush = E2e.layerWith({ push: { privateKey: newPushKey(), http: services.http } })

describe.skipIf(!hasTestDatabase)("notifications end to end", () => {
  layer(E2eWithPush, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect(
      "tell each device of the Member who asked, once, when nobody saw the answer end",
      () =>
        Effect.gen(function* () {
          const { browser: newBrowser, model } = yield* E2e
          const who = person("Olena")
          const { browser: phone } = yield* inHousehold(who, "Kovals")
          const desk = newBrowser()
          yield* signIn(desk, who)
          const signedOut = newBrowser()
          yield* signIn(signedOut, who)
          const taras = yield* joining(phone, person("Taras"))

          const devices = { phone: pushBrowser("o-phone", "uk"), desk: pushBrowser("o-desk", "en") }
          assert.strictEqual(yield* subscribing(phone, devices.phone), 204)
          assert.strictEqual(yield* subscribing(desk, devices.desk), 204)
          assert.strictEqual(yield* subscribing(signedOut, pushBrowser("o-out")), 204)
          assert.strictEqual(yield* subscribing(taras, pushBrowser("o-taras")), 204)
          assert.strictEqual((yield* signedOut.request("POST", "/api/auth/sign-out")).status, 204)

          const thread = yield* newThread(phone)
          yield* phone.request("PUT", `/api/chat/threads/${thread.id}/sharing`, { json: { shared: true } })
          const gate = yield* Deferred.make<undefined>()
          model.script(gated(gate))
          yield* askingAndLeaving(phone, thread, "Beets for Saturday")
          yield* Deferred.succeed(gate, undefined)
          // Another Member reading the shared chat has not seen it for the one who asked.
          yield* Effect.sleep("200 millis")
          assert.strictEqual((yield* seen(taras, thread)).status, 204)
          yield* afterwards

          assert.strictEqual(services.to("o-phone").length, 1)
          assert.strictEqual(services.to("o-desk").length, 1)
          assert.deepStrictEqual([...services.to("o-taras"), ...services.to("o-out")], [])
          const notice = devices.phone.read(services.to("o-phone")[0]?.body ?? new Uint8Array())
          assert.strictEqual(notice.title, "Шеф відповів")
          assert.strictEqual(notice.path, `/chat?thread=${thread.id}`)
          assert.notInclude(JSON.stringify(notice), "boil")
        }),
      30_000
    )

    it.effect(
      "say nothing when a page showed the end, when the Member stopped it, or once turned off",
      () =>
        Effect.gen(function* () {
          const { model } = yield* E2e
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          yield* subscribing(browser, pushBrowser("quiet"))
          const thread = yield* newThread(browser)
          model.script(says("Boil them."))
          const all = yield* Stream.runCollect(asking(browser, thread))
          assert.strictEqual([...all].at(-1)?._tag, "Done")
          assert.strictEqual((yield* seen(browser, thread)).status, 204)

          const stopped = yield* newThread(browser)
          model.script(gated(yield* Deferred.make<undefined>()))
          yield* askingAndLeaving(browser, stopped)
          yield* browser.request("POST", `/api/chat/threads/${stopped.id}/turn/stop`, { json: {} })
          yield* afterwards
          assert.deepStrictEqual(services.to("quiet"), [])

          assert.strictEqual((yield* browser.request("DELETE", "/api/push/subscription")).status, 204)
          model.script(says("Boil them."))
          yield* Stream.runDrain(asking(browser, yield* newThread(browser)))
          yield* afterwards
          assert.deepStrictEqual(services.to("quiet"), [])
        }),
      30_000
    )

    it.effect(
      "hold up no answer while a push service hangs, and forget a browser that is gone",
      () =>
        Effect.gen(function* () {
          const { model } = yield* E2e
          const who = person("Olena")
          const { browser } = yield* inHousehold(who, "Kovals")
          const second = (yield* E2e).browser()
          yield* signIn(second, who)
          yield* subscribing(browser, pushBrowser("hangs-1"))
          yield* subscribing(second, pushBrowser("gone-1"))
          const thread = yield* newThread(browser)
          model.script(says("One."))
          yield* Stream.runDrain(asking(browser, thread))
          yield* afterwards
          assert.strictEqual(services.to("hangs-1").length, 1)
          // The push above is still hanging.
          model.script(says("Two."))
          const next = yield* Effect.forkChild(Stream.runCollect(asking(browser, thread)))
          const answered = yield* Fiber.join(next).pipe(Effect.timeout("3 seconds"))
          assert.strictEqual([...answered].at(-1)?._tag, "Done")
          yield* afterwards
          assert.strictEqual(services.to("hangs-1").length, 2)
          assert.strictEqual(services.to("gone-1").length, 1)
        }),
      30_000
    )

    it.effect(
      "end for a Member who is removed, whose running answer tells nobody",
      () =>
        Effect.gen(function* () {
          const { model } = yield* E2e
          const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
          const taras = yield* joining(olena, person("Taras"))
          const { id } = yield* json(SignedInMember, yield* taras.request("GET", "/api/auth/me"))
          yield* subscribing(taras, pushBrowser("removed"))
          model.script(gated(yield* Deferred.make<undefined>()))
          yield* askingAndLeaving(taras, yield* newThread(taras))
          const removed = yield* olena.request("DELETE", `/api/households/current/members/${id}`)
          assert.isBelow(removed.status, 300)
          yield* afterwards
          assert.deepStrictEqual(services.to("removed"), [])
        }),
      30_000
    )

    it.effect("are refused for an address that is no push service's, and without a session", () =>
      Effect.gen(function* () {
        const app = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const available = yield* json(PushAvailability, yield* browser.request("GET", "/api/push"))
        assert.strictEqual(available._tag, "On")
        for (const host of ["elsewhere.test", "127.0.0.1", "web.push.apple.com.elsewhere.test"]) {
          const refused = yield* browser.request("PUT", "/api/push/subscription", {
            json: pushBrowser("x", "en", host).subscription
          })
          assert.strictEqual(refused.status, 400)
          assert.include(refused.text, "unknownService")
        }
        const stranger = app.browser()
        assert.strictEqual(yield* subscribing(stranger, pushBrowser("stranger")), 401)
        assert.strictEqual((yield* stranger.request("DELETE", "/api/push/subscription")).status, 401)
      })
    )
  })
})
