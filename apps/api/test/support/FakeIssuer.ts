import { NodeHttpServer } from "@effect/platform-node"
import type { Locale } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { exportJWK, generateKeyPair, type CryptoKey, SignJWT } from "jose"
import { createServer } from "node:http"
import { codeChallenge } from "../../src/oidc/Flow.ts"

/** Someone with an account at the test issuer, as its ID tokens name them. */
export interface FakePerson {
  readonly subject: string
  readonly name: string
  readonly locale: Locale
}

/** The person every sign-in is for unless a test says otherwise. */
export const olena: FakePerson = { subject: "authelia-subject-olena", name: "Олена Коваль", locale: "uk" }

/** The client the app is registered as at the test issuer. */
export const testClient = { id: "refood-test", secret: "test-client-secret" } as const

/** How the test issuer misbehaves, when a test asks it to. */
export interface Behaviour {
  discoveryIssuer: Option.Option<string>
  nonce: Option.Option<string>
  signWith: "current" | "unknown"
  lifetimeSeconds: number
  /** Who signs in at the issuer's own `/authorize` page. */
  person: FakePerson
}

const clientCredentials = `Basic ${Buffer.from(`${testClient.id}:${testClient.secret}`).toString("base64")}`

const TokenForm = Schema.Struct({
  grant_type: Schema.Literal("authorization_code"),
  code: Schema.String,
  redirect_uri: Schema.String,
  code_verifier: Schema.String
})

/**
 * An OIDC provider in this process, on a random port: discovery, keys, and a token endpoint that
 * checks the client's credentials, the redirect URL and the PKCE verifier before it issues an
 * RS256-signed ID token. `authorize` stands in for the person signing in at the provider; the
 * issuer's own `GET /authorize` does the same for a browser and redirects it back with the code.
 */
export const makeIssuer = Effect.gen(function* () {
  const current = yield* Effect.promise(() => generateKeyPair("RS256"))
  const unknown = yield* Effect.promise(() => generateKeyPair("RS256"))
  const publicJwk = {
    ...(yield* Effect.promise(() => exportJWK(current.publicKey))),
    kid: "current",
    alg: "RS256",
    use: "sig"
  }
  const codes = new Map<
    string,
    { readonly nonce: string; readonly challenge: string; readonly redirectUri: string; readonly person: FakePerson }
  >()
  const counts = { token: 0, keys: 0, authorize: 0 }
  const behaviour: Behaviour = {
    discoveryIssuer: Option.none(),
    nonce: Option.none(),
    signWith: "current",
    lifetimeSeconds: 300,
    person: olena
  }
  let issuer = ""

  const sign = (key: CryptoKey, kid: string, subject: string, claims: Record<string, unknown>) =>
    Effect.promise(() =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid })
        .setIssuer(issuer)
        .setAudience(testClient.id)
        .setSubject(subject)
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
    HttpRouter.add("GET", "/authorize", (request) =>
      Effect.sync(() => {
        const url = new URL(request.url, issuer)
        const code = authorize(url, behaviour.person)
        const back = new URL(url.searchParams.get("redirect_uri") ?? "")
        back.search = new URLSearchParams({ code, state: url.searchParams.get("state") ?? "", iss: issuer }).toString()
        return HttpServerResponse.redirect(back.href, { status: 302 })
      })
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
        const idToken = yield* sign(key, behaviour.signWith, grant.person.subject, {
          nonce: Option.getOrElse(behaviour.nonce, () => grant.nonce),
          name: grant.person.name,
          locale: grant.person.locale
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
  const authorize = (authorizationUrl: URL, person: FakePerson = olena) => {
    counts.authorize += 1
    const code = `code-${String(counts.authorize)}`
    codes.set(code, {
      nonce: authorizationUrl.searchParams.get("nonce") ?? "",
      challenge: authorizationUrl.searchParams.get("code_challenge") ?? "",
      redirectUri: authorizationUrl.searchParams.get("redirect_uri") ?? "",
      person
    })
    return code
  }

  /** Makes the issuer misbehave in the ways a test names, from the next request on. */
  const misbehave = (patch: Partial<Behaviour>) => {
    Object.assign(behaviour, patch)
  }

  return { issuer: () => issuer, authorize, misbehave, counts }
})
