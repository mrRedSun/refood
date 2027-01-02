import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { ChatMessageId, ChatThreadId, MondayDate, ShoppingListId } from "@refood/domain"
import { WebApi } from "../src/api/WebApi.ts"
import { householdJson, inviteJson, martaJson } from "./fixtures.ts"
import { planIds } from "./planFixtures.ts"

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

/** An api whose turn answers `body` as server-sent events. */
const streaming = (status: number, body: string, contentType = "text/event-stream") =>
  WebApi.layer("https://refood.example.org").pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(body, { status, headers: { "content-type": contentType } })
            )
          )
        )
      )
    )
  )

const turn = Effect.gen(function* () {
  const api = yield* WebApi
  const thread = Schema.decodeUnknownSync(ChatThreadId)(planIds.thread)
  return yield* Stream.runCollect(
    api.turn(thread, "Plan dinner", [], "en", ChatMessageId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5d01"))
  )
})

const sse = (...events: readonly unknown[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")

describe("a turn over server-sent events", () => {
  it.effect("reads each event as an AgentEvent", () =>
    Effect.gen(function* () {
      const events = yield* turn
      assert.deepStrictEqual(
        Array.from(events, (event) => event._tag),
        ["TextDelta", "Done"]
      )
    }).pipe(Effect.provide(streaming(200, sse({ _tag: "TextDelta", text: "Борщ" }, { _tag: "Done" }))))
  )

  it.effect("reports an event it cannot read as ApiUnavailable", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(turn)
      assert.strictEqual(error._tag, "ApiUnavailable")
    }).pipe(Effect.provide(streaming(200, sse({ _tag: "Surprise" }))))
  )

  it.effect("reports a missing session as SignInRequired", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(turn)
      assert.strictEqual(error._tag, "SignInRequired")
    }).pipe(Effect.provide(streaming(401, JSON.stringify({ _tag: "SignInRequired" }), "application/json")))
  )
})

describe("connecting Silpo", () => {
  const connecting = (authorizationUrl: string) =>
    Effect.gen(function* () {
      return yield* (yield* WebApi).silpoConnect("/profile")
    }).pipe(Effect.provide(answering({ "POST /api/silpo/connect": [200, { authorizationUrl }] }).layer))

  it.effect("follows only a web address", () =>
    Effect.gen(function* () {
      const url = yield* connecting("https://silpo.example.org/authorize")
      assert.strictEqual(url.href, "https://silpo.example.org/authorize")
      assert.strictEqual((yield* Effect.flip(connecting("javascript:alert(1)")))._tag, "ApiUnavailable")
    })
  )

  it.effect("keeps a server without Silpo apart from a failure", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* WebApi).silpoConnect("/profile"))
      assert.strictEqual(error._tag, "SilpoNotConfigured")
    }).pipe(Effect.provide(answering({ "POST /api/silpo/connect": [503, { _tag: "SilpoNotConfigured" }] }).layer))
  )
})

describe("calls that get no answer", () => {
  /** Runs `call` against an api that never answers, and reports how it ended after `wait`. */
  const hung = <A, E extends { readonly _tag: string }>(
    call: (api: WebApi["Service"]) => Effect.Effect<A, E>,
    wait: "11 seconds" | "61 seconds"
  ) => {
    const seen: { url?: string; signal?: AbortSignal } = {}
    const never = HttpClient.make((_request, url, signal) => {
      seen.url = url.pathname
      seen.signal = signal
      return Effect.never
    })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.flip(call(yield* WebApi)))
      yield* TestClock.adjust(wait)
      return { error: yield* Fiber.join(fiber), url: seen.url, aborted: seen.signal?.aborted }
    }).pipe(
      Effect.provide(
        WebApi.layer("https://refood.example.org").pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, never)))
      )
    )
  }

  it.effect("asks for the weekly plan under /api and gives up after ten seconds", () =>
    Effect.gen(function* () {
      const week = Schema.decodeUnknownSync(MondayDate)("2027-01-04")
      const result = yield* hung((api) => api.week(week), "11 seconds")
      assert.strictEqual(result.error._tag, "ApiUnavailable")
      assert.strictEqual(result.url, "/api/plans/2027-01-04")
      assert.isTrue(result.aborted)
    })
  )

  it.effect("waits longer for Silpo, and still gives up", () =>
    Effect.gen(function* () {
      const list = Schema.decodeUnknownSync(ShoppingListId)(planIds.list)
      const result = yield* hung((api) => api.matchList(list), "61 seconds")
      assert.strictEqual(result.error._tag, "ApiUnavailable")
      assert.isTrue(result.aborted)
    })
  )
})
