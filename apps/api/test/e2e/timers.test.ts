import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Exit, Scope } from "effect"
import { newPushKey, type PushBrowser, pushBrowser, pushServices } from "../support/FakePush.ts"
import type { Browser } from "./support/Browser.ts"
import { freshDatabase, hasTestDatabase } from "./support/Database.ts"
import { rangWithin, startApp } from "./support/E2eApp.ts"
import { E2e, inHousehold, joining, person, signIn } from "./support/World.ts"

const services = pushServices()
const push = { privateKey: newPushKey(), http: services.http }

const subscribing = (browser: Browser, { subscription }: PushBrowser) =>
  Effect.map(browser.request("PUT", "/api/push/subscription", { json: subscription }), ({ status }) => {
    assert.strictEqual(status, 204)
  })

interface Left {
  readonly key: string
  readonly seconds: number
}

/** What the page sends when a timer changes: all that run, by its own clock. Answers each one's end. */
const reports = (browser: Browser, revision: number, timers: readonly Left[], source = "cooking") =>
  Effect.gen(function* () {
    const sentAt = Date.now()
    const ends = timers.map(({ key, seconds }) => ({ key, endsAt: sentAt + seconds * 1000 }))
    const { status } = yield* browser.request("PUT", "/api/push/timers", {
      json: {
        source,
        revision,
        sentAt,
        timers: ends.map((end) => ({ ...end, cue: "Злити воду", dish: "Паста", path: "/recipes/1/cook?servings=2" }))
      }
    })
    assert.strictEqual(status, 204)
    return ends
  })

const rang = (browser: Browser, key: string, endsAt: number) =>
  Effect.map(
    browser.request("POST", "/api/push/timer-rang", { json: { _tag: "Browser", source: "cooking", key, endsAt } }),
    ({ status }) => {
      assert.strictEqual(status, 204)
    }
  )

/** Past the end of a timer with so many seconds left, the time a page has to say it rang, and the sending. */
const pastEndOf = (seconds: number) =>
  Effect.sleep(Duration.sum(Duration.sum(Duration.seconds(seconds), rangWithin), Duration.millis(1800)))

describe.skipIf(!hasTestDatabase).concurrent("notifications of cooking timers end to end", () => {
  const withApp = <A, E, R>(effect: Effect.Effect<A, E, R | E2e>) =>
    Effect.flatMap(startApp({ push }), (app) => Effect.provideService(effect, E2e, app))

  it.live(
    "tell every device of the cook once, with the app closed, but not one that rang, nor anyone else",
    () =>
      withApp(
        Effect.gen(function* () {
          const { browser: newBrowser } = yield* E2e
          const who = person("Olena")
          const { browser: tablet } = yield* inHousehold(who, "Kovals")
          const phone = newBrowser()
          yield* signIn(phone, who)
          const signedOut = newBrowser()
          yield* signIn(signedOut, who)
          const taras = yield* joining(tablet, person("Taras"))
          const devices = { tablet: pushBrowser("t-tablet", "en"), phone: pushBrowser("t-phone", "uk") }
          yield* subscribing(tablet, devices.tablet)
          yield* subscribing(phone, devices.phone)
          yield* subscribing(signedOut, pushBrowser("t-out"))
          yield* subscribing(taras, pushBrowser("t-taras"))
          yield* reports(signedOut, 1, [{ key: "0:0", seconds: 1 }])
          yield* signedOut.request("POST", "/api/auth/sign-out")

          // The tablet shows the cooking when the first ends, and is closed before the second.
          const [first] = yield* reports(tablet, 1, [
            { key: "1:0", seconds: 1 },
            { key: "2:0", seconds: 4 }
          ])
          yield* Effect.sleep("1100 millis")
          yield* rang(tablet, "1:0", first?.endsAt ?? 0)
          yield* pastEndOf(0)
          assert.deepStrictEqual([services.to("t-tablet").length, services.to("t-phone").length], [0, 1])
          yield* pastEndOf(0)
          assert.deepStrictEqual([services.to("t-tablet").length, services.to("t-phone").length], [1, 2])
          assert.deepStrictEqual([...services.to("t-out"), ...services.to("t-taras")], [])
          assert.deepStrictEqual(devices.phone.read(services.to("t-phone")[0]?.body ?? new Uint8Array()), {
            title: "Паста: час вийшов",
            body: "Злити воду",
            path: "/recipes/1/cook?servings=2",
            tag: "timer-cooking/1:0"
          })
        })
      ),
    40_000
  )

  it.live(
    "say nothing of the old end of a timer that was paused, given more time or stopped, whatever comes late",
    () =>
      withApp(
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          yield* subscribing(browser, pushBrowser("moved"))
          yield* reports(browser, 10, [
            { key: "paused", seconds: 2 },
            { key: "longer", seconds: 2 }
          ])
          yield* reports(browser, 12, [{ key: "longer", seconds: 5 }])
          // Sent before the one above, and slower on its way.
          yield* reports(browser, 11, [
            { key: "paused", seconds: 2 },
            { key: "longer", seconds: 2 }
          ])
          yield* pastEndOf(2)
          assert.strictEqual(services.to("moved").length, 0)
          yield* pastEndOf(0.5)
          assert.strictEqual(services.to("moved").length, 1)
        })
      ),
    40_000
  )

  it.live(
    "come after a restart for a timer that still ran, and not again for one that was told",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* freshDatabase
        const before = yield* Scope.make()
        const app = yield* startApp({ databaseUrl, push }).pipe(Effect.provideService(Scope.Scope, before))
        yield* Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          yield* subscribing(browser, pushBrowser("restart"))
          yield* reports(browser, 1, [
            { key: "told", seconds: 0.5 },
            { key: "runs", seconds: 5 }
          ])
          yield* pastEndOf(0.5)
        }).pipe(Effect.provideService(E2e, app))
        assert.strictEqual(services.to("restart").length, 1)
        yield* Scope.close(before, Exit.void)
        assert.strictEqual(services.to("restart").length, 1)
        yield* startApp({ databaseUrl, push })
        yield* pastEndOf(3)
        assert.strictEqual(services.to("restart").length, 2)
      }),
    40_000
  )

  it.live("are refused without a session or with a page elsewhere, and ignored without a key", () =>
    Effect.gen(function* () {
      const app = yield* startApp()
      yield* Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* reports(browser, 1, [{ key: "off", seconds: 1 }])
        const stranger = app.browser()
        const report = { source: "cooking", revision: 1, sentAt: 0, timers: [] }
        assert.strictEqual((yield* stranger.request("PUT", "/api/push/timers", { json: report })).status, 401)
        const elsewhere = { key: "x", endsAt: 1000, cue: "", dish: "", path: "//elsewhere.test" }
        const refused = yield* browser.request("PUT", "/api/push/timers", {
          json: { ...report, timers: [elsewhere] }
        })
        assert.strictEqual(refused.status, 400)
      }).pipe(Effect.provideService(E2e, app))
    })
  )
})
