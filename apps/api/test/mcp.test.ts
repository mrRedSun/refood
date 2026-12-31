import { assert, describe, it } from "@effect/vitest"
import { McpAuthRepository } from "@refood/db"
import { MemberId } from "@refood/domain"
import { DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { codeChallenge } from "../src/oidc/Flow.ts"
import { OidcClient } from "../src/oidc/OidcClient.ts"
import { McpTokens } from "../src/mcp/McpTokens.ts"
import {
  checkAuthorizeParams,
  isAllowedRedirectUri,
  isMetadataClientId,
  redemption,
  redirectUriMatches,
  verifiesPkce
} from "../src/mcp/Rules.ts"
import { makeRateLimit } from "../src/mcp/RateLimit.ts"
import { ApiSettings } from "../src/Settings.ts"
import { hashToken } from "../src/Tokens.ts"
import { fakeMcpRepository, type TestDocument } from "./support/FakeMcp.ts"
import { emptyState } from "./support/Fakes.ts"
import { makeIssuer } from "./support/Issuer.ts"
import { appOrigin, makeTestApp, setCookie, testSettings } from "./support/TestApp.ts"

const resource = `${appOrigin}/mcp`
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
const clientId = "https://client.example/oauth.json"
const redirectUri = "https://client.example/callback"
const document = { client_id: clientId, client_name: "<Claude>", redirect_uris: [redirectUri] }
const documents = new Map<string, TestDocument>([
  [clientId, { address: "93.184.216.34", body: document }],
  ["https://inside.example/oauth.json", { address: "10.0.0.5", body: document }],
  ["https://other.example/oauth.json", { address: "93.184.216.35", body: document }]
])

describe("MCP authorization rules", () => {
  it("matches redirect URIs exactly, except the port on loopback", () => {
    assert.isTrue(redirectUriMatches("http://127.0.0.1/cb", "http://127.0.0.1:51234/cb"))
    assert.isTrue(redirectUriMatches("cursor://mcp/cb", "cursor://mcp/cb"))
    assert.isFalse(redirectUriMatches("https://a.example/cb", "https://a.example:444/cb"))
    assert.isFalse(redirectUriMatches("https://a.example/cb", "https://a.example/cb/x"))
    assert.isFalse(redirectUriMatches("http://127.0.0.1/cb", "http://127.0.0.1:5/other"))
    for (const bad of [
      "http://a.example/cb",
      "javascript:alert(1)",
      "https://a.example/cb#x",
      "https://u@a.example/"
    ]) {
      assert.isFalse(isAllowedRedirectUri(bad), bad)
    }
  })

  it("takes only a plain https URL with a path as a metadata client id", () => {
    assert.isTrue(isMetadataClientId(clientId))
    for (const bad of ["https://a.example/", "http://a.example/c", "https://a.example/x/../c", "some-uuid"]) {
      assert.isFalse(isMetadataClientId(bad), bad)
    }
  })

  it("accepts PKCE S256 only, for /mcp only", () => {
    // The RFC 7636 appendix B vector.
    assert.isTrue(verifiesPkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"))
    assert.isFalse(verifiesPkce(`${verifier}x`, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"))
    const params = {
      responseType: Option.some("code"),
      codeChallenge: Option.some(codeChallenge(verifier)),
      codeChallengeMethod: Option.some("S256"),
      resource: Option.some(resource),
      scope: Option.none<string>()
    }
    const failure = (patch: Partial<typeof params>) =>
      Option.getOrNull(Result.getFailure(checkAuthorizeParams({ ...params, ...patch }, resource)))
    assert.isNull(failure({}))
    assert.strictEqual(failure({ codeChallengeMethod: Option.some("plain") }), "invalid_request")
    assert.strictEqual(failure({ codeChallengeMethod: Option.none() }), "invalid_request")
    assert.strictEqual(failure({ resource: Option.none() }), "invalid_target")
    assert.strictEqual(failure({ resource: Option.some("https://elsewhere/mcp") }), "invalid_target")
    assert.strictEqual(failure({ scope: Option.some("recipes:read admin") }), "invalid_scope")
  })

  it("revokes on reuse and refuses another client, resource or an expired secret", () => {
    const now = DateTime.makeUnsafe(1000)
    const presented = {
      reused: false,
      expiresAt: DateTime.makeUnsafe(2000),
      grant: { clientId, resource, revoked: false }
    }
    const expected = { clientId, resource, now }
    assert.strictEqual(redemption(presented, expected), "Issue")
    assert.strictEqual(redemption({ ...presented, reused: true }, expected), "RevokeGrant")
    assert.strictEqual(redemption(presented, { ...expected, clientId: "other" }), "Refuse")
    assert.strictEqual(redemption(presented, { ...expected, resource: "other" }), "Refuse")
    assert.strictEqual(redemption(presented, { ...expected, now: presented.expiresAt }), "Refuse")
  })

  it.effect("accepts only an access token issued for /mcp", () =>
    Effect.gen(function* () {
      const repository = yield* McpAuthRepository
      const tokens = yield* McpTokens
      const later = DateTime.add(yield* DateTime.now, { hours: 1 })
      const issue = (audience: string, bearer: string) =>
        Effect.gen(function* () {
          yield* repository.createGrant({
            memberId: MemberId.make("00000000-0000-4000-8000-000000000001"),
            request: {
              clientId,
              clientName: "Claude",
              redirectUri,
              state: Option.none(),
              codeChallenge: codeChallenge(verifier),
              scopes: ["plan:read"],
              resource: audience,
              expiresAt: later
            },
            scopes: ["plan:read"],
            codeHash: bearer,
            codeExpiresAt: later
          })
          const code = yield* Effect.fromOption(yield* repository.redeemCode(bearer))
          yield* repository.issueTokens(code.grant.id, {
            accessHash: hashToken(bearer),
            accessExpiresAt: later,
            refreshHash: `refresh-${bearer}`,
            refreshExpiresAt: later
          })
          return yield* tokens.verify(bearer)
        })
      assert.isTrue(Option.isSome(yield* issue(resource, "a".repeat(43))))
      assert.isTrue(Option.isNone(yield* issue("https://elsewhere.example/mcp", "b".repeat(43))))
      assert.isTrue(Option.isNone(yield* tokens.verify("eyJ.an-authelia.jwt")))
    }).pipe(
      Effect.provide(
        McpTokens.layer.pipe(
          Layer.provideMerge(fakeMcpRepository()),
          Layer.provide(Layer.succeed(ApiSettings, testSettings("https://auth.test")))
        )
      )
    )
  )

  it.effect("limits each address within a window", () =>
    Effect.gen(function* () {
      const allow = makeRateLimit(2)
      assert.deepStrictEqual([yield* allow("a"), yield* allow("a"), yield* allow("a")], [true, true, false])
      assert.isTrue(yield* allow("b"))
      yield* TestClock.adjust("61 minutes")
      assert.isTrue(yield* allow("a"))
    })
  )
})

const Tokens = Schema.Struct({ access_token: Schema.String, refresh_token: Schema.String, scope: Schema.String })

const jsonBody = (response: Response) => Effect.promise((): Promise<unknown> => response.json())

/** The app behind a test OIDC issuer, with a Member signed in through it. */
const signedInApp = Effect.gen(function* () {
  const issuer = yield* makeIssuer
  const oidc = OidcClient.layer.pipe(
    Layer.provide([FetchHttpClient.layer, Layer.succeed(ApiSettings, testSettings(issuer.issuer()))])
  )
  const app = yield* makeTestApp(emptyState(), oidc, issuer.issuer(), undefined, undefined, documents)

  const signIn = (returnTo: string) =>
    Effect.gen(function* () {
      const started = yield* app.request("GET", `/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`)
      const location = new URL(started.headers.get("location") ?? "")
      const query = new URLSearchParams({
        code: issuer.authorize(location),
        state: location.searchParams.get("state") ?? "",
        iss: issuer.issuer()
      })
      const done = yield* app.request("GET", `/auth/callback?${query.toString()}`, {
        cookies: { "__Host-refood_sign_in": setCookie(started, "__Host-refood_sign_in") ?? "" }
      })
      return {
        returnedTo: done.headers.get("location") ?? "",
        session: setCookie(done, "__Host-refood_session") ?? ""
      }
    })

  return { app, signIn }
})

type App = Effect.Success<ReturnType<typeof makeTestApp>>

const authorizeUrl = (patch: Record<string, string> = {}) =>
  `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state: "xyz",
    code_challenge: codeChallenge(verifier),
    code_challenge_method: "S256",
    resource,
    scope: "recipes:read plan:read",
    ...patch
  }).toString()}`

/** Opens the consent page and allows the ticked scopes; returns where the client is sent. */
const consent = (app: App, path: string, session: string, scope: string) =>
  Effect.gen(function* () {
    const shown = yield* app.request("GET", path, { session })
    const html = yield* Effect.promise(() => shown.text())
    const csrf = /name="csrf" value="([0-9a-f]+)"/u.exec(html)?.[1] ?? ""
    const answered = yield* app.request("POST", path, { session, form: { csrf, scope, decision: "allow" } })
    return { shown, html, location: new URL(answered.headers.get("location") ?? "", appOrigin) }
  })

/** A token request as a client sends it: no cookie and no Origin. */
const tokenRequest = (app: App, form: Record<string, string>) =>
  app.request("POST", "/oauth/token", { origin: null, form: { client_id: clientId, resource, ...form } })

const tokens = (response: Response) =>
  Effect.flatMap(jsonBody(response), Schema.decodeUnknownEffect(Tokens)).pipe(Effect.orDie)

/** One stateless 2026-07-28 `tools/list`, as an MCP client sends it. */
const callMcp = (app: App, bearer: string) =>
  app.request("POST", "/mcp", {
    origin: null,
    headers: {
      authorization: `Bearer ${bearer}`,
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/list"
    },
    json: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {}
        }
      }
    }
  })

const createHousehold = (app: App, session: string) =>
  app.request("POST", "/households", { session, json: { name: "Home" } })

describe("the MCP authorization flow against a test OIDC issuer", () => {
  it.live("goes from 401 through CIMD, sign-in and consent to an authenticated call", () =>
    Effect.gen(function* () {
      const { app, signIn } = yield* signedInApp

      const refused = yield* app.request("POST", "/mcp", { origin: null })
      assert.strictEqual(refused.status, 401)
      assert.include(
        refused.headers.get("www-authenticate") ?? "",
        `resource_metadata="${appOrigin}/.well-known/oauth-protected-resource/mcp"`
      )
      const protectedResource = yield* app.request("GET", "/.well-known/oauth-protected-resource/mcp")
      assert.deepInclude(yield* jsonBody(protectedResource), { resource, authorization_servers: [appOrigin] })
      const server = yield* app.request("GET", "/.well-known/oauth-authorization-server")
      assert.deepInclude(yield* jsonBody(server), {
        code_challenge_methods_supported: ["S256"],
        client_id_metadata_document_supported: true
      })

      const authorized = yield* app.request("GET", authorizeUrl())
      const path = authorized.headers.get("location") ?? ""
      const unsigned = yield* app.request("GET", path)
      assert.include(unsigned.headers.get("location") ?? "", "/auth/sign-in")
      const { session, returnedTo } = yield* signIn(path)
      assert.strictEqual(returnedTo, path)

      const { shown, html, location } = yield* consent(app, path, session, "recipes:read")
      assert.include(html, "&lt;Claude&gt;")
      assert.include(html, "<strong>client.example</strong>")
      assert.include(html, 'value="refood:destructive"> ')
      const csp = shown.headers.get("content-security-policy") ?? ""
      assert.include(csp, "frame-ancestors 'none'")
      assert.include(csp, "form-action 'self' https://client.example")
      assert.strictEqual(location.searchParams.get("state"), "xyz")
      assert.strictEqual(location.searchParams.get("iss"), appOrigin)

      const code = location.searchParams.get("code") ?? ""
      const exchange = { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }
      const noResource = yield* tokenRequest(app, { ...exchange, resource: "" })
      assert.deepStrictEqual(yield* jsonBody(noResource), { error: "invalid_target" })
      const first = yield* tokens(yield* tokenRequest(app, exchange))
      assert.strictEqual(first.scope, "recipes:read")
      // A Member without a Household has nothing to reach, and signing in again would not help.
      assert.strictEqual((yield* callMcp(app, first.access_token)).status, 403)
      const home = yield* signIn("/")
      assert.strictEqual((yield* createHousehold(app, home.session)).status, 201)
      const called = yield* callMcp(app, first.access_token)
      assert.strictEqual(called.status, 200)
      assert.include(yield* Effect.promise(() => called.text()), "list_recipes")

      const refresh = { grant_type: "refresh_token", refresh_token: first.refresh_token }
      const second = yield* tokens(yield* tokenRequest(app, refresh))
      assert.notStrictEqual(second.refresh_token, first.refresh_token)
      // Presenting the rotated token again revokes everything the grant issued.
      assert.strictEqual((yield* tokenRequest(app, refresh)).status, 400)
      assert.strictEqual((yield* callMcp(app, second.access_token)).status, 401)
      const after = yield* tokenRequest(app, { grant_type: "refresh_token", refresh_token: second.refresh_token })
      assert.strictEqual(after.status, 400)
    })
  )

  it.live("refuses bad documents, redirect URIs, PKCE, forged consent and a replayed code", () =>
    Effect.gen(function* () {
      const { app, signIn } = yield* signedInApp
      const oversized = yield* app.request("POST", "/oauth/register", {
        origin: null,
        json: { redirect_uris: ["http://127.0.0.1/cb"], padding: "x".repeat(20_000) }
      })
      assert.strictEqual(oversized.status, 400)
      for (const patch of [
        { client_id: "not-a-uuid" },
        { client_id: "https://inside.example/oauth.json" },
        { client_id: "https://other.example/oauth.json" },
        { redirect_uri: "https://evil.example/callback" }
      ]) {
        const response = yield* app.request("GET", authorizeUrl(patch))
        assert.strictEqual(response.status, 400)
        assert.isNull(response.headers.get("location"))
      }
      const plain = yield* app.request("GET", authorizeUrl({ code_challenge_method: "plain" }))
      assert.include(plain.headers.get("location") ?? "", "error=invalid_request")

      const { session } = yield* signIn("/")
      const path = (yield* app.request("GET", authorizeUrl())).headers.get("location") ?? ""
      const form = { csrf: "forged", scope: "recipes:read", decision: "allow" }
      assert.strictEqual((yield* app.request("POST", path, { session, form })).status, 400)
      const crossSite = yield* app.request("POST", path, { session, form, origin: "https://evil.example" })
      assert.strictEqual(crossSite.status, 403)

      const { location } = yield* consent(app, path, session, "recipes:read")
      const exchange = {
        grant_type: "authorization_code",
        code: location.searchParams.get("code") ?? "",
        redirect_uri: redirectUri,
        code_verifier: verifier
      }
      const issued = yield* tokens(yield* tokenRequest(app, exchange))
      assert.strictEqual((yield* tokenRequest(app, exchange)).status, 400)
      assert.strictEqual((yield* callMcp(app, issued.access_token)).status, 401)
    })
  )

  it.live("registers a client dynamically, up to the rate limit", () =>
    Effect.gen(function* () {
      const { app } = yield* signedInApp
      const registration = { origin: null, json: { redirect_uris: ["http://127.0.0.1/cb"] } }
      const registered = yield* app.request("POST", "/oauth/register", registration)
      assert.strictEqual(registered.status, 201)
      const { client_id } = yield* Schema.decodeUnknownEffect(Schema.Struct({ client_id: Schema.String }))(
        yield* jsonBody(registered)
      )
      const authorized = yield* app.request(
        "GET",
        authorizeUrl({ client_id, redirect_uri: "http://127.0.0.1:4000/cb" })
      )
      assert.include(authorized.headers.get("location") ?? "", "/oauth/consent/")
      const statuses = yield* Effect.forEach(
        Array.from({ length: 10 }),
        () => Effect.map(app.request("POST", "/oauth/register", registration), (response) => response.status),
        { concurrency: 1 }
      )
      assert.strictEqual(statuses.at(-1), 429)
    })
  )

  it.live("shows a personal token once, and stops accepting it when revoked", () =>
    Effect.gen(function* () {
      const { app, signIn } = yield* signedInApp
      const { session } = yield* signIn("/")
      yield* createHousehold(app, session)
      const created = yield* app.request("POST", "/mcp-access/tokens", {
        session,
        json: { name: "script", scopes: ["plan:read"], expiresInDays: 1 }
      })
      assert.strictEqual(created.status, 201)
      const { secret, token } = yield* Schema.decodeUnknownEffect(
        Schema.Struct({ secret: Schema.String, token: Schema.Struct({ id: Schema.String }) })
      )(yield* jsonBody(created))
      const listed = yield* app.request("GET", "/mcp-access/tokens", { session })
      assert.notInclude(yield* Effect.promise(() => listed.text()), secret)
      assert.strictEqual((yield* callMcp(app, secret)).status, 200)
      const revoked = yield* app.request("DELETE", `/mcp-access/tokens/${token.id}`, { session })
      assert.strictEqual(revoked.status, 204)
      assert.strictEqual((yield* callMcp(app, secret)).status, 401)
    })
  )
})
