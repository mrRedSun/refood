import { assert, describe, expect, it } from "@effect/vitest"
import { causeOfStatus, outageAnnotations, quotaAnnotations, ServiceCause, type ServiceName } from "@refood/domain"
import { Clock, Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { HttpClient, HttpClientResponse, HttpRouter } from "effect/http"
import { Faults } from "../src/health/Faults.ts"
import { type Probe, Probes } from "../src/health/Probes.ts"
import { ServiceHealthRoutes } from "../src/health/ServiceHealth.ts"
import { afterProbe, stateOf, unprobed } from "../src/health/Verdict.ts"

const refused = ServiceCause.cases.Refused.make({})
const broken = ServiceCause.cases.Broken.make({})

describe("a service's state", () => {
  it("turns bad only on a second refusal of refood in a row", () => {
    const once = afterProbe(unprobed, refused)
    expect(stateOf(once, 0)).toBe("ok")
    expect(stateOf(afterProbe(once, refused), 0)).toBe("fault")
    expect(stateOf(afterProbe(afterProbe(once, undefined), refused), 0)).toBe("ok")
  })

  it("reports their outage as down, however long it lasts", () => {
    expect(stateOf(afterProbe(afterProbe(unprobed, broken), broken), 0)).toBe("down")
  })

  it("turns bad on the third failure of refood's own in real use", () => {
    expect(stateOf(unprobed, 2)).toBe("ok")
    expect(stateOf(unprobed, 3)).toBe("fault")
  })
})

const probe = (service: Probe["service"], status: number): Probe => ({
  service,
  ask: Effect.map(
    HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status })))
    ).get("https://probe.example/"),
    ({ status: answered }) => (answered === 200 ? Option.none() : Option.some(causeOfStatus(answered)))
  ).pipe(Effect.orDie)
})

/** The endpoint over these probes, with `faults` minutes of failures in real use for each service. */
const appWith = (probes: readonly Probe[], faults: Partial<Record<ServiceName, number>> = {}) =>
  HttpRouter.toWebHandler(
    ServiceHealthRoutes.pipe(
      Layer.provide(Layer.succeed(Probes, probes)),
      Layer.provide(Layer.succeed(Faults, { recent: (service) => faults[service] ?? 0 }))
    ),
    { disableLogger: true }
  )

const read = (handler: (request: Request) => Promise<Response>) =>
  Effect.promise(async () => {
    const response = await handler(new Request("http://refood.test/health/services"))
    return { status: response.status, body: await response.text() }
  })

describe("GET /health/services", () => {
  it.effect("answers 503 for a failure of refood's own, naming services and states alone", () =>
    Effect.gen(function* () {
      const app = appWith([probe("model", 200)], { model: 3 })
      assert.deepStrictEqual(yield* read(app.handler), {
        status: 503,
        body: JSON.stringify({ status: "fault", services: { model: "fault", photos: "ok" } })
      })
      yield* Effect.promise(() => app.dispose())
    })
  )

  it.effect("stays 200 through their outage, and says which service is down", () =>
    Effect.gen(function* () {
      const app = appWith([probe("silpo", 503)])
      assert.deepStrictEqual(yield* read(app.handler), {
        status: 200,
        body: JSON.stringify({ status: "ok", services: { silpo: "down", photos: "ok" } })
      })
      yield* Effect.promise(() => app.dispose())
    })
  )

  it.effect("asks a service once in five minutes, however often it is read", () =>
    Effect.gen(function* () {
      let asked = 0
      const counted: Probe = {
        service: "signIn",
        ask: Effect.sync(() => {
          asked += 1
          return Option.some(refused)
        })
      }
      const app = appWith([counted])
      yield* read(app.handler)
      assert.strictEqual((yield* read(app.handler)).status, 200)
      assert.strictEqual(asked, 1)
      yield* Effect.promise(() => app.dispose())
    })
  )
})

describe("the failures the api counts from its log", () => {
  const recent = (service: ServiceName) =>
    Effect.gen(function* () {
      const faults = yield* Faults
      return faults.recent(service, yield* Clock.currentTimeMillis)
    })
  const annotated = (fields: object) => Effect.logWarning("failed").pipe(Effect.annotateLogs({ ...fields }))

  it.effect.each([
    ["a refusal, annotated", annotated(outageAnnotations("model", refused))],
    ["a refusal, passed with the message", Effect.logWarning("failed", outageAnnotations("model", refused))],
    ["a spent AI allowance", annotated(quotaAnnotations)]
  ] as const)("count %s", ([, log]) =>
    Effect.gen(function* () {
      yield* log
      assert.strictEqual(yield* recent("model"), 1)
    }).pipe(Effect.provide(Faults.layer))
  )

  it.effect("count minutes, not lines, and forget them after a quarter of an hour", () =>
    Effect.gen(function* () {
      const fail = annotated(outageAnnotations("photos", refused))
      yield* Effect.all([fail, fail, fail])
      assert.strictEqual(yield* recent("photos"), 1)
      yield* TestClock.adjust("1 minute")
      yield* fail
      yield* TestClock.adjust("1 minute")
      yield* fail
      assert.strictEqual(yield* recent("photos"), 3)
      yield* TestClock.adjust("15 minutes")
      assert.strictEqual(yield* recent("photos"), 0)
    }).pipe(Effect.provide(Faults.layer))
  )

  it.effect("leave out an outage of theirs", () =>
    Effect.gen(function* () {
      yield* annotated(outageAnnotations("silpo", broken))
      assert.strictEqual(yield* recent("silpo"), 0)
    }).pipe(Effect.provide(Faults.layer))
  )
})
