import { causeOfStatus, ServiceCause, userAgent } from "@refood/domain"
import { Cache, Cause, Clock, Context, Data, Duration, Effect, Exit, Layer, Redacted, Result, Schema } from "effect"
import { HttpClient, HttpClientError, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { createLocalJWKSet, errors as joseErrors, type JSONWebKeySet, jwtVerify } from "jose"
import { ApiSettings, isSecureOrLoopback } from "../Settings.ts"
import { checkClaims, type ClaimsRefusal, type IdTokenClaims, type VerifiedIdentity } from "./Flow.ts"

/** The provider could not be reached, or answered with something unusable. Logged by `step` only. */
export class OidcUnavailable extends Data.TaggedError("OidcUnavailable")<{
  readonly step: "discovery" | "token" | "keys"
  readonly cause: unknown
  /** Whose side it is on. */
  readonly failure: ServiceCause
  readonly status?: number | undefined
}> {}

/** The one place a failed request to the provider becomes a `ServiceCause`. */
const unavailable = (step: OidcUnavailable["step"]) => (cause: unknown) => {
  const status = HttpClientError.isHttpClientError(cause) ? cause.response?.status : undefined
  const silent = Cause.isTimeoutError(cause) || (HttpClientError.isHttpClientError(cause) && status === undefined)
  return new OidcUnavailable({
    step,
    cause,
    status,
    failure: silent
      ? ServiceCause.cases.Silent.make({})
      : step === "token" && status === 400
        ? // A code that was used or ran out: signing in again gets a new one.
          ServiceCause.cases.Internal.make({})
        : status === undefined
          ? ServiceCause.cases.Refused.make({})
          : causeOfStatus(status)
  })
}

/** The provider answered, but its ID token does not sign anyone in. */
export class IdTokenRejected extends Data.TaggedError("IdTokenRejected")<{
  readonly reason: "Invalid" | ClaimsRefusal
}> {}

class UnknownSigningKey extends Data.TaggedError("UnknownSigningKey")<{ readonly cause: unknown }> {}

/** What the app needs from the provider's discovery document. */
export interface ProviderMetadata {
  readonly issuer: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly jwksUri: string
  /** The provider sends `iss` with every authorization response, so a response without one is refused (RFC 9207). */
  readonly issuerParameterRequired: boolean
}

const Endpoint = Schema.String.check(
  Schema.makeFilter((value: string) => URL.canParse(value) && isSecureOrLoopback(new URL(value)))
)

const Discovery = Schema.Struct({
  issuer: Schema.String,
  authorization_endpoint: Endpoint,
  token_endpoint: Endpoint,
  jwks_uri: Endpoint,
  authorization_response_iss_parameter_supported: Schema.optional(Schema.Boolean),
  code_challenge_methods_supported: Schema.optional(Schema.Array(Schema.String))
})

const TokenResponse = Schema.Struct({ id_token: Schema.String, token_type: Schema.String })

const KeySet = Schema.Struct({ keys: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) })

/** The signature algorithms accepted on ID tokens. Authelia signs with RS256 unless configured otherwise. */
const algorithms = ["RS256", "PS256", "ES256", "EdDSA"]

/** Documents from the provider are small; anything larger is refused unread. */
const maxBodyLength = 256 * 1024

const readJson = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    const text = yield* Effect.filterOrFail(
      response.text,
      (body) => body.length <= maxBodyLength,
      () => new Error("The provider's response is too large")
    )
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text)
  })

/**
 * The effectful half of OIDC sign-in with Authelia: discovery, the code exchange, and ID token
 * verification against the provider's keys. Discovery and keys are cached; a token signed with a
 * key the cache does not know refreshes the keys once.
 */
export class OidcClient extends Context.Service<
  OidcClient,
  {
    readonly metadata: Effect.Effect<ProviderMetadata, OidcUnavailable>
    /** Exchanges the code with its PKCE verifier and verifies the ID token, including its `nonce`. */
    readonly exchange: (input: {
      readonly code: string
      readonly codeVerifier: string
      readonly nonce: string
    }) => Effect.Effect<VerifiedIdentity, OidcUnavailable | IdTokenRejected>
  }
>()("@refood/api/OidcClient") {
  static readonly layer = Layer.effect(
    OidcClient,
    Effect.gen(function* () {
      const settings = (yield* ApiSettings).oidc
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", userAgent)),
        HttpClient.filterStatusOk
      )
      const keepSuccessFor =
        (duration: Duration.Input) =>
        (exit: Exit.Exit<unknown, unknown>): Duration.Input =>
          Exit.isSuccess(exit) ? duration : Duration.zero

      const discover = Effect.gen(function* () {
        const url = `${settings.issuer}/.well-known/openid-configuration`
        const document = yield* http.get(url, { acceptJson: true }).pipe(Effect.flatMap(readJson(Discovery)))
        // OIDC Discovery, section 4.3: the document must name exactly the issuer it was read from.
        if (document.issuer !== settings.issuer) {
          yield* Effect.fail(new Error("The discovery document names another issuer"))
        }
        const methods = document.code_challenge_methods_supported
        if (methods !== undefined && !methods.includes("S256")) {
          yield* Effect.fail(new Error("The provider does not support PKCE S256"))
        }
        return {
          issuer: document.issuer,
          authorizationEndpoint: document.authorization_endpoint,
          tokenEndpoint: document.token_endpoint,
          jwksUri: document.jwks_uri,
          issuerParameterRequired: document.authorization_response_iss_parameter_supported === true
        } satisfies ProviderMetadata
      }).pipe(Effect.timeout("5 seconds"), Effect.mapError(unavailable("discovery")))
      const discovery = yield* Cache.makeWith(() => discover, { capacity: 1, timeToLive: keepSuccessFor("1 hour") })
      const metadata = Cache.get(discovery, undefined)

      const fetchKeys = Effect.gen(function* () {
        const provider = yield* metadata
        const keySet = yield* http
          .get(provider.jwksUri, { acceptJson: true })
          .pipe(Effect.flatMap(readJson(KeySet)), Effect.timeout("5 seconds"), Effect.mapError(unavailable("keys")))
        const jwks: JSONWebKeySet = { keys: keySet.keys.map((key) => ({ ...key })) }
        return createLocalJWKSet(jwks)
      })
      const keys = yield* Cache.makeWith(() => fetchKeys, { capacity: 1, timeToLive: keepSuccessFor("10 minutes") })

      const verifyOnce = Effect.fnUntraced(function* (idToken: string, issuer: string) {
        const keySet = yield* Cache.get(keys, undefined)
        const now = yield* Clock.currentTimeMillis
        const verified = yield* Effect.tryPromise({
          try: () =>
            jwtVerify(idToken, keySet, {
              issuer,
              audience: settings.clientId,
              algorithms,
              currentDate: new Date(now),
              clockTolerance: 60,
              maxTokenAge: "10 minutes",
              requiredClaims: ["sub", "exp", "iat", "nonce"]
            }),
          catch: (cause) =>
            cause instanceof joseErrors.JWKSNoMatchingKey
              ? new UnknownSigningKey({ cause })
              : new IdTokenRejected({ reason: "Invalid" })
        })
        const claims: IdTokenClaims = verified.payload
        return claims
      })

      // A token signed with a key the cache does not know refreshes the keys once: the provider may
      // have rotated them since they were cached.
      const verify = (idToken: string, issuer: string) =>
        verifyOnce(idToken, issuer).pipe(
          Effect.catchTag("UnknownSigningKey", () =>
            Cache.invalidate(keys, undefined).pipe(Effect.andThen(verifyOnce(idToken, issuer)))
          ),
          Effect.catchTag("UnknownSigningKey", () => Effect.fail(new IdTokenRejected({ reason: "Invalid" })))
        )

      const exchange = Effect.fn("OidcClient.exchange")(function* (input: {
        readonly code: string
        readonly codeVerifier: string
        readonly nonce: string
      }) {
        const provider = yield* metadata
        const request = HttpClientRequest.post(provider.tokenEndpoint).pipe(
          HttpClientRequest.acceptJson,
          // RFC 6749, section 2.3.1: client credentials are form-encoded before Basic authentication.
          HttpClientRequest.basicAuth(
            encodeURIComponent(settings.clientId),
            Redacted.make(encodeURIComponent(Redacted.value(settings.clientSecret)))
          ),
          HttpClientRequest.bodyUrlParams({
            grant_type: "authorization_code",
            code: input.code,
            redirect_uri: settings.redirectUrl,
            code_verifier: input.codeVerifier
          })
        )
        const tokens = yield* http
          .execute(request)
          .pipe(
            Effect.flatMap(readJson(TokenResponse)),
            Effect.timeout("10 seconds"),
            Effect.mapError(unavailable("token"))
          )
        if (tokens.token_type.toLowerCase() !== "bearer") {
          yield* Effect.fail(unavailable("token")(new Error("Unexpected token type")))
        }
        const claims = yield* verify(tokens.id_token, provider.issuer)
        const identity = checkClaims(claims, { nonce: input.nonce, clientId: settings.clientId })
        return yield* Result.match(identity, {
          onSuccess: Effect.succeed,
          onFailure: (reason) => Effect.fail(new IdTokenRejected({ reason }))
        })
      })

      return OidcClient.of({ metadata, exchange })
    })
  )
}
