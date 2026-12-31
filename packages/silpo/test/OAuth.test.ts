import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Option, Redacted } from "effect"
import {
  type AuthorizationServer,
  authorizationUrl,
  checkCallback,
  codeChallenge,
  discover,
  exchangeCode,
  refreshTokens,
  wellKnownUrl
} from "../src/index.ts"
import { fakeHttp, issuer, json, metadataRoute, resource, serverMetadata } from "./support/FakeSilpoAuth.ts"

const server: AuthorizationServer = {
  issuer,
  authorizationEndpoint: serverMetadata.authorization_endpoint,
  tokenEndpoint: serverMetadata.token_endpoint,
  registrationEndpoint: Option.none(),
  clientIdMetadataDocuments: false,
  issuerParameterRequired: true
}

const failureTag = <A, E extends { readonly _tag: string }>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.map(Exit.findErrorOption(exit), (error) => error._tag) : Option.none()

describe("OAuth metadata", () => {
  it("puts the well-known segment between the host and the path", () => {
    assert.strictEqual(
      wellKnownUrl("https://mcp.example-silpo.test/mcp", "oauth-protected-resource"),
      "https://mcp.example-silpo.test/.well-known/oauth-protected-resource/mcp"
    )
    assert.strictEqual(
      wellKnownUrl("https://auth.example-silpo.test", "oauth-authorization-server"),
      "https://auth.example-silpo.test/.well-known/oauth-authorization-server"
    )
  })

  it("computes the S256 challenge from RFC 7636 appendix B", () => {
    assert.strictEqual(
      codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    )
  })

  it.effect("finds the authorization server the MCP server names", () =>
    Effect.gen(function* () {
      const found = yield* discover(resource)
      assert.strictEqual(found.issuer, issuer)
      assert.strictEqual(found.tokenEndpoint, `${issuer}/token`)
      assert.isTrue(found.issuerParameterRequired)
    }).pipe(Effect.provide(fakeHttp(metadataRoute()).layer))
  )

  it.effect("refuses documents that name another resource or issuer, lack S256 or use http", () =>
    Effect.gen(function* () {
      const cases = [
        { resource: { resource: "https://elsewhere.test/mcp" } },
        { server: { issuer: "https://elsewhere.test" } },
        { server: { code_challenge_methods_supported: ["plain"] } },
        { server: { token_endpoint: "http://auth.example-silpo.test/token" } },
        { resource: { authorization_servers: ["http://auth.example-silpo.test"] } }
      ]
      for (const overrides of cases) {
        const exit = yield* discover(resource).pipe(
          Effect.provide(fakeHttp(metadataRoute(overrides)).layer),
          Effect.exit
        )
        assert.deepStrictEqual(failureTag(exit), Option.some("SilpoAuthUnavailable"), JSON.stringify(overrides))
      }
    })
  )
})

describe("OAuth authorization", () => {
  it("sends the resource, the challenge and S256", () => {
    const url = new URL(
      authorizationUrl({
        server,
        clientId: "https://refood.example/oauth/client.json",
        redirectUri: "https://refood.example/silpo/callback",
        resource,
        scope: "cart",
        state: "state-1",
        codeVerifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
      })
    )
    assert.strictEqual(url.origin + url.pathname, `${issuer}/authorize`)
    assert.strictEqual(url.searchParams.get("resource"), resource)
    assert.strictEqual(url.searchParams.get("code_challenge"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256")
    assert.strictEqual(url.searchParams.get("response_type"), "code")
  })

  it.effect("checks state, then iss, then the server's error, then the code", () =>
    Effect.gen(function* () {
      const expected = { stateMatches: (state: string) => state === "state-1", server }
      const callback = (params: Partial<Record<"state" | "iss" | "error" | "code", string>>) =>
        checkCallback(
          {
            state: Option.fromNullishOr(params.state),
            iss: Option.fromNullishOr(params.iss),
            error: Option.fromNullishOr(params.error),
            code: Option.fromNullishOr(params.code)
          },
          expected
        ).pipe(
          Effect.flip,
          Effect.orElseSucceed(() => "ok")
        )
      assert.strictEqual(yield* callback({ state: "other", iss: issuer, code: "c" }), "StateMismatch")
      assert.strictEqual(yield* callback({ iss: issuer, code: "c" }), "StateMismatch")
      assert.strictEqual(yield* callback({ state: "state-1", iss: "https://evil.test", code: "c" }), "IssuerMismatch")
      assert.strictEqual(yield* callback({ state: "state-1", code: "c" }), "IssuerMismatch")
      assert.strictEqual(yield* callback({ state: "state-1", iss: issuer, error: "access_denied" }), "Declined")
      assert.strictEqual(yield* callback({ state: "state-1", iss: issuer, code: "" }), "MissingCode")
      assert.strictEqual(
        yield* checkCallback(
          { state: Option.some("state-1"), iss: Option.some(issuer), error: Option.none(), code: Option.some("c") },
          expected
        ),
        "c"
      )
      const lenient = { ...expected, server: { ...server, issuerParameterRequired: false } }
      assert.strictEqual(
        yield* checkCallback(
          { state: Option.some("state-1"), iss: Option.none(), error: Option.none(), code: Option.some("c") },
          lenient
        ),
        "c"
      )
    })
  )
})

describe("OAuth tokens", () => {
  it.effect("exchanges a code with the verifier and the resource", () => {
    const http = fakeHttp((request) =>
      request.url === `${issuer}/token`
        ? json({ access_token: "a1", token_type: "Bearer", expires_in: 600, refresh_token: "r1", scope: "cart" })
        : undefined
    )
    return Effect.gen(function* () {
      const tokens = yield* exchangeCode({
        server,
        clientId: "client",
        redirectUri: "https://refood.example/silpo/callback",
        resource,
        code: "code-1",
        codeVerifier: "verifier-1"
      })
      assert.strictEqual(Redacted.value(tokens.accessToken), "a1")
      assert.strictEqual(Redacted.value(tokens.refreshToken), "r1")
      const form = http.seen[0]?.form
      assert.strictEqual(form?.get("grant_type"), "authorization_code")
      assert.strictEqual(form?.get("code_verifier"), "verifier-1")
      assert.strictEqual(form?.get("resource"), resource)
    }).pipe(Effect.provide(http.layer))
  })

  it.effect("keeps the previous refresh token when the server sends none", () =>
    Effect.gen(function* () {
      const tokens = yield* refreshTokens({ server, clientId: "client", resource, refreshToken: Redacted.make("r0") })
      assert.strictEqual(Redacted.value(tokens.accessToken), "a2")
      assert.strictEqual(Redacted.value(tokens.refreshToken), "r0")
    }).pipe(Effect.provide(fakeHttp(() => json({ access_token: "a2", token_type: "bearer" })).layer))
  )

  it.effect("reports a refused grant apart from an unreachable server", () =>
    Effect.gen(function* () {
      const refused = yield* refreshTokens({ server, clientId: "c", resource, refreshToken: Redacted.make("r0") }).pipe(
        Effect.provide(fakeHttp(() => json({ error: "invalid_grant" }, 400)).layer),
        Effect.exit
      )
      assert.deepStrictEqual(failureTag(refused), Option.some("SilpoGrantRejected"))
      const down = yield* refreshTokens({ server, clientId: "c", resource, refreshToken: Redacted.make("r0") }).pipe(
        Effect.provide(fakeHttp(() => new Response("busy", { status: 503 })).layer),
        Effect.exit
      )
      assert.deepStrictEqual(failureTag(down), Option.some("SilpoAuthUnavailable"))
      const mac = yield* refreshTokens({ server, clientId: "c", resource, refreshToken: Redacted.make("r0") }).pipe(
        Effect.provide(fakeHttp(() => json({ access_token: "a", token_type: "mac" })).layer),
        Effect.exit
      )
      assert.deepStrictEqual(failureTag(mac), Option.some("SilpoAuthUnavailable"))
    })
  )
})
