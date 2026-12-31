import { NodeHttpServer } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { exportJWK, generateKeyPair, type CryptoKey, SignJWT } from "jose"
import { createServer } from "node:http"
import { codeChallenge } from "../src/oidc/Flow.ts"
import { OidcClient } from "../src/oidc/OidcClient.ts"
import { ApiSettings } from "../src/Settings.ts"
import { emptyState, type FakeState } from "./support/Fakes.ts"
import { appOrigin, makeTestApp, setCookie, testSettings } from "./support/TestApp.ts"

/** How the test issuer misbehaves, when a test asks it to. */
interface Behaviour {
  discoveryIssuer: Option.Option<string>
  nonce: Option.Option<string>
  signWith: "current" | "unknown"
  lifetimeSeconds: number
}

const clientCredentials = `Basic ${Buffer.from("refood-test:test-client-secret").toString("base64")}`

const TokenForm = Schema.Struct({
  grant_type: Schema.Literal("authorization_code"),
  code: Schema.String,
  redirect_uri: Schema.String,
  code_verifier: Schema.String
})

/**
 * An OIDC provider in this process, on a random port: discovery, keys, and a token endpoint that
 * checks the client's credentials, the redirect URL and the PKCE verifier before it issues an
 * RS256-signed ID token. `authorize` stands in for the person signing in at the provider.
 */
const makeIssuer = Effect.gen(function* () {
  const current = yield* Effect.promise(() => generateKeyPair("RS256"))
  const unknown = yield* Effect.promise(() => generateKeyPair("RS256"))
  const publicJwk = {
    ...(yield* Effect.promise(() => exportJWK(current.publicKey))),
    kid: "current",
    alg: "RS256",
    use: "sig"
  }
  const codes = new Map<string, { readonly nonce: string; readonly challenge: string; readonly redirectUri: string }>()
  const counts = { token: 0, keys: 0 }
  const behaviour: Behaviour = {
    discoveryIssuer: Option.none(),
    nonce: Option.none(),
    signWith: "current",
    lifetimeSeconds: 300
  }
  let issuer = ""

  const sign = (key: CryptoKey, kid: string, claims: Record<string, unknown>) =>
    Effect.promise(() =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid })
        .setIssuer(issuer)
        .setAudience("refood-test")
        .setSubject("authelia-subject-olena")
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + behaviour.lifetimeSeconds)
        .sign(key)
    )

  const routes = Layer.mergeAll(
    HttpRouter.add(
      "GET",
      "/.well-known/openid-configuration",
      Effect.suspend(() =>
        HttpServerResponse.json({
          issuer: Option.getOrElse(behaviour.discoveryIssuer, () => issuer),
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          authorization_response_iss_parameter_supported: true,
          code_challenge_methods_supported: ["S256"]
        })
      )
    ),
    HttpRouter.add(
      "GET",
      "/jwks",
      Effect.suspend(() => {
        counts.keys += 1
        return HttpServerResponse.json({ keys: [publicJwk] })
      })
    ),
    HttpRouter.add(
      "POST",
      "/token",
      Effect.gen(function* () {
        counts.token += 1
        const request = yield* HttpServerRequest.HttpServerRequest
        const form = yield* HttpServerRequest.schemaBodyUrlParams(TokenForm)
        const grant = codes.get(form.code)
        codes.delete(form.code)
        if (
          request.headers["authorization"] !== clientCredentials ||
          grant?.redirectUri !== form.redirect_uri ||
          codeChallenge(form.code_verifier) !== grant.challenge
        ) {
          return yield* HttpServerResponse.json({ error: "invalid_grant" }, { status: 400 })
        }
        const key = behaviour.signWith === "current" ? current.privateKey : unknown.privateKey
        const idToken = yield* sign(key, behaviour.signWith, {
          nonce: Option.getOrElse(behaviour.nonce, () => grant.nonce),
          name: "Олена Коваль",
          locale: "uk"
        })
        return yield* HttpServerResponse.json({ id_token: idToken, token_type: "Bearer", access_token: "unused" })
      }).pipe(Effect.orDie)
    )
  )

  const context = yield* Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" }))
    )
  )
  issuer = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)

  /** The person signs in at the provider, which redirects back with a code for this request. */
  const authorize = (authorizationUrl: URL) => {
    const code = `code-${String(codes.size + counts.token)}`
    codes.set(code, {
      nonce: authorizationUrl.searchParams.get("nonce") ?? "",
      challenge: authorizationUrl.searchParams.get("code_challenge") ?? "",
      redirectUri: authorizationUrl.searchParams.get("redirect_uri") ?? ""
    })
    return code
  }

  /** Makes the issuer misbehave in the ways a test names, from the next request on. */
  const misbehave = (patch: Partial<Behaviour>) => {
    Object.assign(behaviour, patch)
  }

  return { issuer: () => issuer, authorize, misbehave, counts }
})

const withIssuer = <A, E>(
  test: (input: {
    readonly issuer: Effect.Success<typeof makeIssuer>
    readonly app: Effect.Success<ReturnType<typeof makeTestApp>>
    readonly state: FakeState
  }) => Effect.Effect<A, E>
) =>
  Effect.gen(function* () {
    const issuer = yield* makeIssuer
    const state = emptyState()
    const oidc = OidcClient.layer.pipe(
      Layer.provide([FetchHttpClient.layer, Layer.succeed(ApiSettings, testSettings(issuer.issuer()))])
    )
    const app = yield* makeTestApp(state, oidc, issuer.issuer())
    return yield* test({ issuer, app, state })
  })

/** The browser's first step: the app sends it to the provider and sets the sign-in cookie. */
const startSignIn = (app: Effect.Success<ReturnType<typeof makeTestApp>>, returnTo = "/plan") =>
  Effect.gen(function* () {
    const response = yield* app.request("GET", `/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`)
    assert.strictEqual(response.status, 302)
    return {
      location: new URL(response.headers.get("location") ?? ""),
      browser: setCookie(response, "__Host-refood_sign_in") ?? ""
    }
  })

const callback = (
  app: Effect.Success<ReturnType<typeof makeTestApp>>,
  params: Record<string, string>,
  browser: string | undefined
) =>
  app.request(
    "GET",
    `/auth/callback?${new URLSearchParams(params).toString()}`,
    browser === undefined ? {} : { cookies: { "__Host-refood_sign_in": browser } }
  )

describe("signing in against a test OIDC issuer", () => {
  it.live("signs in with code, PKCE S256, state, nonce and iss, then starts a session", () =>
    withIssuer(({ issuer, app, state }) =>
      Effect.gen(function* () {
        const { location, browser } = yield* startSignIn(app, "/invite/abc")
        assert.strictEqual(location.origin, issuer.issuer())
        assert.strictEqual(location.searchParams.get("code_challenge_method"), "S256")
        assert.isNull(location.searchParams.get("code_verifier"))
        assert.strictEqual(location.searchParams.get("redirect_uri"), `${appOrigin}/auth/callback`)

        const code = issuer.authorize(location)
        const params = { code, state: location.searchParams.get("state") ?? "", iss: issuer.issuer() }
        const response = yield* callback(app, params, browser)
        assert.strictEqual(response.status, 302)
        assert.strictEqual(response.headers.get("location"), "/invite/abc")
        const session = setCookie(response, "__Host-refood_session") ?? ""
        const attributes =
          response.headers.getSetCookie().find((header) => header.startsWith("__Host-refood_session=")) ?? ""
        for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
          assert.include(attributes, attribute)
        }
        assert.strictEqual(setCookie(response, "__Host-refood_sign_in"), "")

        const me = yield* app.request("GET", "/api/auth/me", { session })
        const body: unknown = yield* Effect.promise(() => me.json())
        assert.deepInclude(body, { displayName: "Олена Коваль", locale: "uk", householdId: null })
        assert.strictEqual([...state.members.values()][0]?.subject, "authelia-subject-olena")

        const replay = yield* callback(app, params, browser)
        assert.strictEqual(replay.status, 400)
        assert.strictEqual(state.sessions.size, 1)
      })
    )
  )

  it.live("refuses a callback in a browser that did not start the sign-in", () =>
    withIssuer(({ issuer, app, state }) =>
      Effect.gen(function* () {
        const { location } = yield* startSignIn(app)
        const code = issuer.authorize(location)
        const params = { code, state: location.searchParams.get("state") ?? "", iss: issuer.issuer() }
        assert.strictEqual((yield* callback(app, params, undefined)).status, 400)
        assert.strictEqual((yield* callback(app, params, "b".repeat(43))).status, 400)
        assert.strictEqual(issuer.counts.token, 0)
        assert.strictEqual(state.sessions.size, 0)
      })
    )
  )

  it.live("never sends a code to the token endpoint when state or iss is wrong", () =>
    withIssuer(({ issuer, app, state }) =>
      Effect.gen(function* () {
        const first = yield* startSignIn(app)
        const code = issuer.authorize(first.location)
        const wrongState = yield* callback(app, { code, state: "x".repeat(43), iss: issuer.issuer() }, first.browser)
        assert.strictEqual(wrongState.status, 400)

        const second = yield* startSignIn(app)
        const state2 = second.location.searchParams.get("state") ?? ""
        const otherIssuer = yield* callback(app, { code, state: state2, iss: "https://evil.example" }, second.browser)
        assert.strictEqual(otherIssuer.status, 400)

        const third = yield* startSignIn(app)
        const state3 = third.location.searchParams.get("state") ?? ""
        const noIssuer = yield* callback(app, { code, state: state3 }, third.browser)
        assert.strictEqual(noIssuer.status, 400)
        assert.strictEqual(issuer.counts.token, 0)
        assert.strictEqual(state.sessions.size, 0)
      })
    )
  )

  it.live("refuses an ID token with another nonce, an unknown key, or past its expiry", () =>
    withIssuer(({ issuer, app, state }) =>
      Effect.gen(function* () {
        const attempt = (setUp: () => void) =>
          Effect.gen(function* () {
            setUp()
            const { location, browser } = yield* startSignIn(app)
            const code = issuer.authorize(location)
            const state = location.searchParams.get("state") ?? ""
            return yield* callback(app, { code, state, iss: issuer.issuer() }, browser)
          })

        const otherNonce = yield* attempt(() => {
          issuer.misbehave({ nonce: Option.some("n".repeat(43)) })
        })
        assert.strictEqual(otherNonce.status, 400)

        const keysBefore = issuer.counts.keys
        const unknownKey = yield* attempt(() => {
          issuer.misbehave({ nonce: Option.none(), signWith: "unknown" })
        })
        assert.strictEqual(unknownKey.status, 400)
        assert.strictEqual(issuer.counts.keys - keysBefore, 1, "an unknown key refreshes the key set once")

        const expired = yield* attempt(() => {
          issuer.misbehave({ signWith: "current", lifetimeSeconds: -120 })
        })
        assert.strictEqual(expired.status, 400)
        assert.strictEqual(state.sessions.size, 0)
        assert.strictEqual(state.members.size, 0)
      })
    )
  )

  it.live("does not start a sign-in when discovery names another issuer", () =>
    withIssuer(({ issuer, app }) =>
      Effect.gen(function* () {
        issuer.misbehave({ discoveryIssuer: Option.some("https://evil.example") })
        const response = yield* app.request("GET", "/auth/sign-in")
        assert.strictEqual(response.status, 503)
        assert.include(response.headers.get("content-security-policy") ?? "", "frame-ancestors 'none'")
      })
    )
  )
})
