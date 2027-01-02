import { assert, describe, it } from "@effect/vitest"
import { PushSubscriptionRepository, type SubscribedBrowser } from "@refood/db"
import { MemberId } from "@refood/domain"
import { Duration, Effect, Fiber, Latch, Layer, Option, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { PushSender } from "../../src/push/PushSender.ts"
import { ApiSettings } from "../../src/Settings.ts"
import { newPushKey, pushBrowser, pushServices } from "../support/FakePush.ts"
import { captureLogs, testSettings } from "../support/TestApp.ts"

const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01")

const message = {
  keepFor: Duration.minutes(3),
  notice: (locale: "en" | "uk") => ({
    title: locale === "en" ? "Beets" : "Буряк",
    body: "Secret title",
    path: "/chat",
    tag: "t"
  })
}

const setup = (
  browsers: readonly SubscribedBrowser[],
  answer?: (url: string) => Effect.Effect<Response>,
  privateKey: Option.Option<string> = Option.some(newPushKey())
) => {
  const services = pushServices(answer)
  const removed: string[] = []
  const lines: string[] = []
  const layer = PushSender.layer.pipe(
    Layer.provide([
      services.http,
      Layer.succeed(ApiSettings, {
        ...testSettings("https://auth.test"),
        pushPrivateKey: Option.map(privateKey, (key) => Redacted.make(key))
      }),
      Layer.succeed(PushSubscriptionRepository, {
        put: () => Effect.void,
        remove: () => Effect.void,
        removeEndpoint: (endpoint) => Effect.sync(() => void removed.push(endpoint)),
        of: (memberId) => Effect.succeed(memberId === olena ? browsers : [])
      })
    ]),
    Layer.provideMerge(captureLogs(lines))
  )
  const send = Effect.flatMap(PushSender, (push) => push.send(olena, message)).pipe(Effect.provide(layer))
  return { ...services, removed, lines, send, layer }
}

describe("sending notifications", () => {
  it.effect("sends each browser one it can read, in its language, kept as long as the caller says", () =>
    Effect.gen(function* () {
      const phone = pushBrowser("phone", "uk")
      const desk = pushBrowser("desk", "en", "fcm.googleapis.com")
      const { send, sent, to } = setup([phone.subscription, desk.subscription])
      yield* send
      assert.strictEqual(sent.length, 2)
      assert.deepStrictEqual(phone.read(to("phone")[0]?.body ?? new Uint8Array()), message.notice("uk"))
      assert.deepStrictEqual(desk.read(to("desk")[0]?.body ?? new Uint8Array()), message.notice("en"))
      const headers = to("desk")[0]?.headers ?? {}
      assert.strictEqual(headers["ttl"], "180")
      assert.strictEqual(headers["content-encoding"], "aes128gcm")
      assert.match(headers["authorization"] ?? "", /^vapid t=\S+, k=B\S+$/u)
    })
  )

  it.effect("forgets a browser the push service says is gone, and keeps one it has trouble with", () =>
    Effect.gen(function* () {
      const names = ["gone", "missing", "busy", "moved", "fine"]
      const status: Readonly<Record<string, number>> = { gone: 410, missing: 404, busy: 503, moved: 307 }
      const { lines, removed, send, sent } = setup(
        names.map((name) => pushBrowser(name).subscription),
        (url) => Effect.succeed(new Response(null, { status: status[url.split("/").at(-1) ?? ""] ?? 201 }))
      )
      yield* send
      assert.sameMembers(removed, ["https://web.push.apple.com/gone", "https://web.push.apple.com/missing"])
      // Nobody is asked twice, so nobody is told twice.
      assert.strictEqual(sent.length, names.length)
      const logged = lines.join("\n")
      assert.include(logged, "status-503")
      for (const secret of ["web.push.apple.com", "Secret title", olena]) assert.notInclude(logged, secret)
    })
  )

  it.effect("gives up on a push service that never answers, after the others had theirs", () =>
    Effect.gen(function* () {
      // Each message is encrypted and signed on real time, so the clock moves only once both requests
      // have reached their push service; moving it sooner would time out "fine" as well.
      const bothPosted = yield* Latch.make()
      let posted = 0
      const { send, to } = setup([pushBrowser("hangs").subscription, pushBrowser("fine").subscription], (url) =>
        Effect.suspend(() => {
          posted += 1
          return posted === 2 ? bothPosted.open : Effect.void
        }).pipe(
          Effect.andThen(url.endsWith("hangs") ? Effect.never : Effect.succeed(new Response(null, { status: 201 })))
        )
      )
      const sending = yield* Effect.forkChild(send)
      yield* bothPosted.await
      yield* TestClock.adjust("10 seconds")
      yield* Fiber.join(sending)
      assert.strictEqual(to("fine").length, 1)
    })
  )

  it.effect("posts nowhere but to a push service, whatever was kept", () =>
    Effect.gen(function* () {
      const { send, sent } = setup([
        pushBrowser("x", "en", "elsewhere.test").subscription,
        { ...pushBrowser("odd").subscription, p256dh: `B${"_".repeat(86)}` }
      ])
      yield* send
      assert.deepStrictEqual(sent, [])
    })
  )

  it.effect("is off without a key, and does not start with a wrong one", () =>
    Effect.gen(function* () {
      const off = setup([pushBrowser("phone").subscription], undefined, Option.none())
      const availability = Effect.map(Effect.service(PushSender), (push) => push.availability._tag)
      assert.strictEqual(yield* Effect.provide(availability, off.layer), "Off")
      yield* off.send
      assert.deepStrictEqual(off.sent, [])
      const wrong = setup([], undefined, Option.some("not a key"))
      const refused = yield* Effect.flip(Effect.provide(availability, wrong.layer))
      assert.strictEqual(refused._tag, "PushSettingsInvalid")
    })
  )
})
