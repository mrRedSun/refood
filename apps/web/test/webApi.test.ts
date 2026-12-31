import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Option } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { WebApi } from "../src/api/WebApi.ts"
import { householdJson, inviteJson, martaJson } from "./fixtures.ts"

interface Seen {
  readonly method: string
  readonly url: string
}

/** An api that answers from a table of `METHOD path` to status and JSON body, and records what it saw. */
const answering = (table: Readonly<Record<string, readonly [status: number, body: unknown]>>) => {
  const seen: Seen[] = []
  const client = HttpClient.make((request, url) => {
    seen.push({ method: request.method, url: url.toString() })
    const answer = table[`${request.method} ${url.pathname}`] ?? [404, { _tag: "NotFound" }]
    const [status, body] = answer
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(status === 204 ? null : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" }
        })
      )
    )
  })
  return {
    seen,
    layer: WebApi.layer("https://refood.example.org").pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)))
  }
}

const offline = WebApi.layer("https://refood.example.org").pipe(
  Layer.provide(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request }) }))
      )
    )
  )
)

describe("WebApi over the RefoodApi contract", () => {
  it.effect("reads the signed-in Member from /api/auth/me on the api's origin", () => {
    const api = answering({ "GET /api/auth/me": [200, martaJson] })
    return Effect.gen(function* () {
      const member = yield* (yield* WebApi).me
      assert.strictEqual(member.displayName, "Marta Koval")
      assert.isTrue(Option.isSome(member.householdId))
      assert.deepStrictEqual(api.seen, [{ method: "GET", url: "https://refood.example.org/api/auth/me" }])
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("reports a missing session as SignInRequired", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* WebApi).me)
      assert.strictEqual(error._tag, "SignInRequired")
    }).pipe(Effect.provide(answering({ "GET /api/auth/me": [401, { _tag: "SignInRequired" }] }).layer))
  )

  it.effect("reads no Household as none, not as a failure", () =>
    Effect.gen(function* () {
      const api = yield* WebApi
      assert.isTrue(Option.isNone(yield* api.currentHousehold))
    }).pipe(Effect.provide(answering({ "GET /api/households/current": [409, { _tag: "HouseholdRequired" }] }).layer))
  )

  it.effect("creates a Household and an invite", () => {
    const api = answering({
      "POST /api/households": [201, householdJson],
      "POST /api/households/current/invites": [201, inviteJson]
    })
    return Effect.gen(function* () {
      const webApi = yield* WebApi
      const created = yield* webApi.createHousehold("Koval kitchen")
      assert.strictEqual(created.household.name, "Koval kitchen")
      const invite = yield* webApi.createInvite
      assert.strictEqual(invite.url, inviteJson.url)
      assert.deepStrictEqual(
        api.seen.map((request) => request.method),
        ["POST", "POST"]
      )
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("names AlreadyInHousehold, which the view explains", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* WebApi).createHousehold("Second"))
      assert.strictEqual(error._tag, "AlreadyInHousehold")
    }).pipe(Effect.provide(answering({ "POST /api/households": [409, { _tag: "AlreadyInHousehold" }] }).layer))
  )

  it.effect("signs out with a POST", () => {
    const api = answering({ "POST /api/auth/sign-out": [204, null] })
    return Effect.gen(function* () {
      yield* (yield* WebApi).signOut
      assert.deepStrictEqual(api.seen, [{ method: "POST", url: "https://refood.example.org/api/auth/sign-out" }])
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("turns network failures and unexpected answers into ApiUnavailable", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* WebApi).me)
      assert.strictEqual(error._tag, "ApiUnavailable")
    }).pipe(Effect.provide(offline))
  )

  it.effect("treats a body the contract does not describe as ApiUnavailable", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* WebApi).me)
      assert.strictEqual(error._tag, "ApiUnavailable")
    }).pipe(Effect.provide(answering({ "GET /api/auth/me": [200, { id: "not-a-uuid" }] }).layer))
  )

  it.effect("gives up on an api that never answers, and aborts the request", () => {
    let signal: AbortSignal | undefined
    const hung = HttpClient.make((_request, _url, abort) => {
      signal = abort
      return Effect.never
    })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.flip((yield* WebApi).me))
      yield* TestClock.adjust("11 seconds")
      assert.strictEqual((yield* Fiber.join(fiber))._tag, "ApiUnavailable")
      assert.isTrue(signal?.aborted)
    }).pipe(
      Effect.provide(
        WebApi.layer("https://refood.example.org").pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, hung)))
      )
    )
  })
})
