import { NodeHttpServer } from "@effect/platform-node"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { exportJWK, generateKeyPair, type CryptoKey, SignJWT } from "jose"
import { createServer } from "node:http"
import { codeChallenge } from "../../src/oidc/Flow.ts"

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
export const makeIssuer = Effect.gen(function* () {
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
