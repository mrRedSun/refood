import { createHash, randomBytes } from "node:crypto"
import { Data, Effect, Option, Redacted, Schema } from "effect"
import { type HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { SilpoUnavailable } from "./Errors.ts"
import { exchange, oauthBounds, parseJson, readBody, turnedAway } from "./Http.ts"
import { required } from "./Require.ts"

// OAuth 2.1 for one public client: metadata discovery (RFC 9728, RFC 8414), Dynamic Client
// Registration (RFC 7591), PKCE S256, the authorization code and refresh token grants with a
// resource indicator (RFC 8707), and revocation (RFC 7009).

/** RFC 9728 protected resource metadata, as much of it as refood reads. */
export const ProtectedResourceMetadata = Schema.Struct({
  resource: Schema.String,
  authorization_servers: Schema.NonEmptyArray(Schema.String)
})

/** RFC 8414 authorization server metadata, as much of it as refood reads. */
export const AuthorizationServerMetadata = Schema.Struct({
  issuer: Schema.String,
  authorization_endpoint: Schema.String,
  token_endpoint: Schema.String,
  registration_endpoint: Schema.optionalKey(Schema.String),
  revocation_endpoint: Schema.optionalKey(Schema.String),
  code_challenge_methods_supported: Schema.optionalKey(Schema.Array(Schema.String)),
  client_id_metadata_document_supported: Schema.optionalKey(Schema.Boolean),
  authorization_response_iss_parameter_supported: Schema.optionalKey(Schema.Boolean)
})
export type AuthorizationServerMetadata = typeof AuthorizationServerMetadata.Type

const RegistrationResponse = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_secret: Schema.optionalKey(Schema.String),
  token_endpoint_auth_method: Schema.optionalKey(Schema.String)
})

const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.String,
  expires_in: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
  refresh_token: Schema.optionalKey(Schema.NonEmptyString),
  scope: Schema.optionalKey(Schema.String)
})

const TokenErrorResponse = Schema.Struct({ error: Schema.String })

/** Tokens as a token endpoint returned them; `expiresIn` is in seconds. */
export interface IssuedTokens {
  readonly accessToken: Redacted.Redacted
  readonly refreshToken: Option.Option<Redacted.Redacted>
  readonly expiresIn: Option.Option<number>
  readonly scope: Option.Option<string>
}

/**
 * Why a token request failed. `InvalidGrant`: the code or refresh token is no longer good.
 * `Rejected`: the endpoint answered with another error, so nothing was issued. `Ambiguous`: no
 * readable answer arrived, so Silpo may have issued tokens that were lost.
 */
export class TokenRequestFailed extends Data.TaggedError("TokenRequestFailed")<{
  readonly kind: "InvalidGrant" | "Rejected" | "Ambiguous"
  /** What happened, for the log and the Member. */
  readonly failure: SilpoUnavailable
}> {}

const metadataError = new SilpoUnavailable({ reason: "Metadata" })
/** Only a document that is not there or not readable is worth looking for at the other address. */
const notThere = (error: SilpoUnavailable) =>
  error.reason === "Metadata" && (error.status === undefined || error.status === 404)

const isHttps = (value: string): boolean => {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

/** The well-known URL for an identifier with a path, inserted after the host (RFC 8414 §3.1, RFC 9728 §3.1). */
export const wellKnownUrl = (identifier: string, suffix: string): string => {
  const url = new URL(identifier)
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "")
  return `${url.origin}/.well-known/${suffix}${path}`
}

const isOk = (response: HttpClientResponse.HttpClientResponse): boolean =>
  response.status >= 200 && response.status < 300

const getJson = <S extends Schema.Decoder<unknown>>(
  http: HttpClient.HttpClient,
  url: string,
  schema: S
): Effect.Effect<S["Type"], SilpoUnavailable> =>
  exchange(http, HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson), oauthBounds, (response) =>
    isOk(response) ? readBody(response, oauthBounds.maxBytes) : Effect.fail(turnedAway("Metadata", response))
  ).pipe(
    Effect.flatMap(parseJson),
    Effect.flatMap((json) => Schema.decodeUnknownEffect(schema)(json).pipe(Effect.mapError(() => metadataError)))
  )

/**
 * Discovers the authorization server for an MCP endpoint: its protected resource metadata, whose
 * `resource` must be the endpoint itself, then the first listed server's metadata, whose `issuer`
 * must be that server. Every endpoint must be `https`, and PKCE S256 must be advertised.
 */
export const discoverAuthorizationServer = (
  http: HttpClient.HttpClient,
  resource: string
): Effect.Effect<AuthorizationServerMetadata, SilpoUnavailable> =>
  Effect.gen(function* () {
    const resourceMetadata = yield* getJson(
      http,
      wellKnownUrl(resource, "oauth-protected-resource"),
      ProtectedResourceMetadata
    ).pipe(
      Effect.catchIf(notThere, () =>
        getJson(http, `${new URL(resource).origin}/.well-known/oauth-protected-resource`, ProtectedResourceMetadata)
      )
    )
    const issuer = resourceMetadata.authorization_servers[0]
    if (resourceMetadata.resource !== resource || !isHttps(issuer)) yield* Effect.fail(metadataError)
    const metadata = yield* getJson(
      http,
      wellKnownUrl(issuer, "oauth-authorization-server"),
      AuthorizationServerMetadata
    ).pipe(
      Effect.catchIf(notThere, () =>
        getJson(http, `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, AuthorizationServerMetadata)
      )
    )
    const endpoints = [
      metadata.authorization_endpoint,
      metadata.token_endpoint,
      ...(metadata.registration_endpoint === undefined ? [] : [metadata.registration_endpoint]),
      ...(metadata.revocation_endpoint === undefined ? [] : [metadata.revocation_endpoint])
    ]
    if (
      metadata.issuer !== issuer ||
      !endpoints.every(isHttps) ||
      !(metadata.code_challenge_methods_supported ?? []).includes("S256")
    ) {
      yield* Effect.fail(metadataError)
    }
    return metadata
  })

/**
 * What refood tells an authorization server about itself, by registration or in its Client ID
 * Metadata Document: a public web client that comes back to `redirectUri`.
 */
export const clientMetadata = (redirectUri: string) =>
  ({
    client_name: "refood",
    application_type: "web",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none"
  }) as const

/**
 * Registers refood as a public client (no secret; PKCE authenticates it), with Dynamic Client
 * Registration, which MCP 2026-07-28 keeps only for servers without Client ID Metadata Documents.
 * It names the `application_type` as that revision requires: `web`, since the callback is
 * refood's server. A registration that comes back with a secret or another authentication method
 * is refused, since refood stores none.
 */
export const registerClient = (
  http: HttpClient.HttpClient,
  metadata: AuthorizationServerMetadata,
  redirectUri: string
): Effect.Effect<string, SilpoUnavailable> =>
  Effect.gen(function* () {
    const registrationError = new SilpoUnavailable({ reason: "Registration" })
    const endpoint = yield* required(Option.fromUndefinedOr(metadata.registration_endpoint), registrationError)
    const json = yield* exchange(
      http,
      HttpClientRequest.post(endpoint).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJsonUnsafe(clientMetadata(redirectUri))
      ),
      oauthBounds,
      (response) =>
        isOk(response) ? readBody(response, oauthBounds.maxBytes) : Effect.fail(turnedAway("Registration", response))
    ).pipe(Effect.flatMap(parseJson))
    const registration = yield* Schema.decodeUnknownEffect(RegistrationResponse)(json).pipe(
      Effect.mapError(() => registrationError)
    )
    if (registration.client_secret !== undefined || (registration.token_endpoint_auth_method ?? "none") !== "none") {
      yield* Effect.fail(registrationError)
    }
    return registration.client_id
  })

/** A PKCE pair (RFC 7636): a 256-bit verifier and its S256 challenge. */
export const makePkce = (): { readonly verifier: string; readonly challenge: string } => {
  const verifier = randomBytes(32).toString("base64url")
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }
}

/** An unguessable `state` value. */
export const makeState = (): string => randomBytes(32).toString("base64url")

export interface AuthorizationRequest {
  readonly clientId: string
  readonly redirectUri: string
  readonly resource: string
  readonly challenge: string
  readonly state: string
  readonly scope: Option.Option<string>
}

export const authorizationUrl = (metadata: AuthorizationServerMetadata, request: AuthorizationRequest): string => {
  const url = new URL(metadata.authorization_endpoint)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", request.clientId)
  url.searchParams.set("redirect_uri", request.redirectUri)
  url.searchParams.set("code_challenge", request.challenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("state", request.state)
  url.searchParams.set("resource", request.resource)
  if (Option.isSome(request.scope)) url.searchParams.set("scope", request.scope.value)
  return url.href
}

const tokenError = (response: HttpClientResponse.HttpClientResponse, text: string): TokenRequestFailed => {
  const failure = turnedAway("TokenEndpoint", response)
  if (response.status === 400 || response.status === 401) {
    try {
      const error = Schema.decodeUnknownOption(TokenErrorResponse)(JSON.parse(text))
      if (Option.isSome(error) && error.value.error === "invalid_grant") {
        return new TokenRequestFailed({ kind: "InvalidGrant", failure })
      }
    } catch {
      // Not JSON: an error all the same.
    }
  }
  return new TokenRequestFailed({ kind: "Rejected", failure })
}

const unreadableTokens = new TokenRequestFailed({
  kind: "Ambiguous",
  failure: new SilpoUnavailable({ reason: "MalformedResponse" })
})

/** Posts a grant to the token endpoint once. No retry: a refresh token may be good for one use only. */
export const requestTokens = (
  http: HttpClient.HttpClient,
  metadata: AuthorizationServerMetadata,
  grant: Readonly<Record<string, string>>
): Effect.Effect<IssuedTokens, TokenRequestFailed> =>
  exchange(
    http,
    HttpClientRequest.post(metadata.token_endpoint).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams(grant)
    ),
    oauthBounds,
    (response) =>
      readBody(response, oauthBounds.maxBytes).pipe(
        Effect.flatMap((text) => (isOk(response) ? Effect.succeed(text) : Effect.fail(tokenError(response, text))))
      )
  ).pipe(
    Effect.catchTag("SilpoUnavailable", (failure) =>
      Effect.fail(new TokenRequestFailed({ kind: "Ambiguous", failure }))
    ),
    Effect.flatMap((text) =>
      parseJson(text).pipe(
        Effect.flatMap((json) => Schema.decodeUnknownEffect(TokenResponse)(json)),
        // A success that cannot be read may still have rotated the refresh token.
        Effect.mapError(() => unreadableTokens)
      )
    ),
    Effect.flatMap((body) =>
      body.token_type.toLowerCase() === "bearer"
        ? Effect.succeed({
            accessToken: Redacted.make(body.access_token),
            refreshToken: Option.map(Option.fromUndefinedOr(body.refresh_token), (token) => Redacted.make(token)),
            expiresIn: Option.fromUndefinedOr(body.expires_in),
            scope: Option.fromUndefinedOr(body.scope)
          })
        : Effect.fail(unreadableTokens)
    )
  )

/** Revokes a token where Silpo supports it. Best effort: a failure changes nothing for refood. */
export const revokeToken = (
  http: HttpClient.HttpClient,
  metadata: AuthorizationServerMetadata,
  clientId: string,
  token: Redacted.Redacted
): Effect.Effect<void> =>
  metadata.revocation_endpoint === undefined
    ? Effect.void
    : exchange(
        http,
        HttpClientRequest.post(metadata.revocation_endpoint).pipe(
          HttpClientRequest.bodyUrlParams({ token: Redacted.value(token), client_id: clientId })
        ),
        oauthBounds,
        () => Effect.void
      ).pipe(Effect.ignore)
