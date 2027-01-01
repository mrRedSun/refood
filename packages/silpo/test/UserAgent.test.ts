import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { HttpClient, type HttpClientRequest } from "effect/http"
import { inspectLiveTools, SILPO_MCP_URL, SilpoClient } from "../src/index.ts"
import { fakeSilpoHttp, type FakeSilpoState, ISSUER, makeState } from "./support/FakeSilpo.ts"
import { KEYS, makeStores, OKSANA, settingsFor, testLayer } from "./support/Fakes.ts"

/** The invented Silpo, keeping every request that reaches it. */
const recording = (state: FakeSilpoState, seen: HttpClientRequest.HttpClientRequest[]) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (fake) =>
      HttpClient.mapRequest(fake, (request) => {
        seen.push(request)
        return request
      })
    )
  ).pipe(Layer.provide(fakeSilpoHttp(state)))

describe("the User-Agent toward Silpo", () => {
  for (const era of ["modern", "legacy"] as const) {
    it.effect(`is on every request of sign-in, tokens, revocation and ${era} tools`, () => {
      const seen: HttpClientRequest.HttpClientRequest[] = []
      // A token this short-lived is refreshed before the first tool call.
      const state = makeState({ era, expiresIn: 30 })
      const http = recording(state, seen)
      const layer = SilpoClient.layer.pipe(
        Layer.provide(Layer.merge(testLayer(state, makeStores(), settingsFor(KEYS)), http))
      )
      return Effect.gen(function* () {
        const client = yield* SilpoClient
        const { authorizationUrl, pending } = yield* client.startAuthorization(OKSANA)
        const callbackState = new URL(authorizationUrl).searchParams.get("state") ?? ""
        yield* client.completeAuthorization(OKSANA, pending, {
          code: "code-invented",
          state: callbackState,
          iss: ISSUER
        })
        yield* client.withSession(OKSANA, (session) => session.readCart)
        const [access] = [...state.liveAccessTokens].slice(-1)
        yield* Effect.flatMap(HttpClient.HttpClient, (raw) =>
          inspectLiveTools(raw, SILPO_MCP_URL, Redacted.make(access ?? ""))
        ).pipe(Effect.provide(http))
        yield* client.disconnect(OKSANA)

        const asked = new Set(seen.map((request) => `${request.method} ${new URL(request.url).pathname}`))
        for (const expected of [
          "GET /.well-known/oauth-protected-resource/mcp",
          "GET /.well-known/oauth-authorization-server",
          "POST /register",
          "POST /token",
          "POST /revoke",
          "POST /mcp",
          ...(era === "legacy" ? ["DELETE /mcp"] : [])
        ]) {
          assert.isTrue(asked.has(expected), expected)
        }
        assert.deepStrictEqual([...new Set(seen.map((request) => request.headers["user-agent"]))], ["refood/1.0.0"])
      }).pipe(Effect.provide(layer))
    })
  }
})
