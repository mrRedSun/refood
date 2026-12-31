import { Data, DateTime, Duration, Effect, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { createHash } from "node:crypto"
import type { SilpoTokens } from "./TokenCipher.ts"

/**
 * The OAuth 2.1 client refood uses with Silpo's authorization server, following the MCP
 * authorization profile: the MCP server names its authorization server in its protected resource
 * metadata (RFC 9728), the authorization server describes itself (RFC 8414), and every request
 * names the MCP server as the resource (RFC 8707). Codes use PKCE S256, and the `iss` of an
 * authorization response is checked (RFC 9207).
 */

/** Silpo's authorization server could not be reached, or answered with something unusable. */
export class SilpoAuthUnavailable extends Data.TaggedError("SilpoAuthUnavailable")<{
  readonly step: "resource" | "server" | "token"
  readonly cause: unknown
}> {}

/**
 * The authorization server refused a code or a refresh token (`invalid_grant` and the like), so
 * the connection can only be made again by the Member. Its error text is not kept.
 */
export class SilpoGrantRejected extends Data.TaggedError("SilpoGrantRejected")<{
  readonly error: string
}> {}

/** What refood needs to know about Silpo's authorization server. */
export interface AuthorizationServer {
  readonly issuer: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly registrationEndpoint: Option.Option<string>
  /** Whether the server accepts a client id that is the URL of a Client ID Metadata Document. */
  readonly clientIdMetadataDocuments: boolean
  /** The server sends `iss` with every authorization response, so one without it is refused. */
  readonly issuerParameterRequired: boolean
}

const isHttps = (value: string): boolean => URL.canParse(value) && new URL(value).protocol === "https:"

const HttpsUrl = Schema.String.check(Schema.makeFilter((value: string) => isHttps(value)))

const ResourceMetadata = Schema.Struct({
  resource: Schema.String,
  authorization_servers: Schema.Array(HttpsUrl).check(Schema.isMinLength(1))
})

const ServerMetadata = Schema.Struct({
  issuer: Schema.String,
  authorization_endpoint: HttpsUrl,
  token_endpoint: HttpsUrl,
  registration_endpoint: Schema.optional(HttpsUrl),
  code_challenge_methods_supported: Schema.optional(Schema.Array(Schema.String)),
  client_id_metadata_document_supported: Schema.optional(Schema.Boolean),
  authorization_response_iss_parameter_supported: Schema.optional(Schema.Boolean)
})

const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.String,
  expires_in: Schema.optional(Schema.Finite.check(Schema.isGreaterThan(0))),
  refresh_token: Schema.optional(Schema.NonEmptyString),
  scope: Schema.optional(Schema.String)
})

const ErrorResponse = Schema.Struct({ error: Schema.String })

/** Documents from the server are small; anything larger is refused. */
const maxBodyLength = 64 * 1024

const readJson = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
    const text = yield* response.text
    if (text.length > maxBodyLength) {
      yield* Effect.fail(new Error("The response is too large"))
    }
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text)
  })

/**
 * Where a well-known document for `url` lives: the well-known path goes between the host and the
 * URL's own path (RFC 8414 section 3.1, RFC 9728 section 3.1).
 */
export const wellKnownUrl = (url: string, name: string): string => {
  const parsed = new URL(url)
  const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/u, "")
  return `${parsed.origin}/.well-known/${name}${path}`
}

/** The PKCE S256 challenge for a verifier (RFC 7636, section 4.2). */
export const codeChallenge = (verifier: string): string =>
  createHash("sha256").update(verifier, "ascii").digest("base64url")

/** Finds Silpo's authorization server from the MCP server's URL, checking what each document says. */
export const discover = (resource: string) =>
  Effect.gen(function* () {
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk)
    const protectedResource = yield* http
      .get(wellKnownUrl(resource, "oauth-protected-resource"), { acceptJson: true })
      .pipe(
        Effect.flatMap(readJson(ResourceMetadata)),
        Effect.filterOrFail(
          (document) => document.resource === resource,
          () => new Error("The resource metadata names another resource")
        ),
        Effect.timeout("5 seconds"),
        Effect.mapError((cause) => new SilpoAuthUnavailable({ step: "resource", cause }))
      )
    const issuer = protectedResource.authorization_servers[0] ?? ""
    const server = yield* http.get(wellKnownUrl(issuer, "oauth-authorization-server"), { acceptJson: true }).pipe(
      Effect.flatMap(readJson(ServerMetadata)),
      Effect.filterOrFail(
        (document) => document.issuer === issuer,
        () => new Error("The authorization server metadata names another issuer")
      ),
      Effect.filterOrFail(
        (document) => document.code_challenge_methods_supported?.includes("S256") === true,
        () => new Error("The authorization server does not offer PKCE S256")
      ),
      Effect.timeout("5 seconds"),
      Effect.mapError((cause) => new SilpoAuthUnavailable({ step: "server", cause }))
    )
    return {
      issuer: server.issuer,
      authorizationEndpoint: server.authorization_endpoint,
      tokenEndpoint: server.token_endpoint,
      registrationEndpoint: Option.fromNullishOr(server.registration_endpoint),
      clientIdMetadataDocuments: server.client_id_metadata_document_supported === true,
      issuerParameterRequired: server.authorization_response_iss_parameter_supported === true
    } satisfies AuthorizationServer
  })

/** The URL that sends a Member to Silpo to connect their account. */
export const authorizationUrl = (input: {
  readonly server: AuthorizationServer
  readonly clientId: string
  readonly redirectUri: string
  readonly resource: string
  readonly scope: string
  readonly state: string
  readonly codeVerifier: string
}): string => {
  const url = new URL(input.server.authorizationEndpoint)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", input.clientId)
  url.searchParams.set("redirect_uri", input.redirectUri)
  url.searchParams.set("scope", input.scope)
  url.searchParams.set("state", input.state)
  url.searchParams.set("resource", input.resource)
  url.searchParams.set("code_challenge", codeChallenge(input.codeVerifier))
  url.searchParams.set("code_challenge_method", "S256")
  return url.href
}

/** Why a callback from Silpo cannot complete a connection. */
export type CallbackRefusal = "StateMismatch" | "IssuerMismatch" | "Declined" | "MissingCode"

/**
 * Checks Silpo's redirect back: `state` first, then `iss` (RFC 9207), then the server's error,
 * then the code. `stateMatches` compares in constant time; the caller holds the expected value.
 */
export const checkCallback = (
  params: {
    readonly state: Option.Option<string>
    readonly iss: Option.Option<string>
    readonly error: Option.Option<string>
    readonly code: Option.Option<string>
  },
  expected: { readonly stateMatches: (state: string) => boolean; readonly server: AuthorizationServer }
): Effect.Effect<string, CallbackRefusal> => {
  if (Option.isNone(params.state) || !expected.stateMatches(params.state.value)) {
    return Effect.fail("StateMismatch")
  }
  const issuerOk = Option.match(params.iss, {
    onNone: () => !expected.server.issuerParameterRequired,
    onSome: (iss) => iss === expected.server.issuer
  })
  if (!issuerOk) {
    return Effect.fail("IssuerMismatch")
  }
  if (Option.isSome(params.error)) {
    return Effect.fail("Declined")
  }
  return Option.match(
    Option.filter(params.code, (code) => code.length > 0),
    {
      onNone: () => Effect.fail("MissingCode" as const),
      onSome: Effect.succeed
    }
  )
}

/** Without `expires_in`, an access token is treated as valid for five minutes. */
const defaultLifetime = Duration.minutes(5)

const tokenRequest = (
  server: AuthorizationServer,
  form: Readonly<Record<string, string>>,
  previousRefreshToken: Option.Option<Redacted.Redacted>
) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const request = HttpClientRequest.post(server.tokenEndpoint).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams(form)
    )
    const response = yield* http.execute(request).pipe(
      Effect.timeout("10 seconds"),
      Effect.mapError((cause) => new SilpoAuthUnavailable({ step: "token", cause }))
    )
    if (response.status === 400 || response.status === 401) {
      const refused = yield* readJson(ErrorResponse)(response).pipe(
        Effect.mapError((cause) => new SilpoAuthUnavailable({ step: "token", cause }))
      )
      yield* Effect.fail(new SilpoGrantRejected({ error: refused.error }))
    }
    if (response.status < 200 || response.status >= 300) {
      yield* Effect.fail(new SilpoAuthUnavailable({ step: "token", cause: `status ${String(response.status)}` }))
    }
    const tokens = yield* readJson(TokenResponse)(response).pipe(
      Effect.filterOrFail(
        (body) => body.token_type.toLowerCase() === "bearer",
        () => new Error("Unexpected token type")
      ),
      Effect.mapError((cause) => new SilpoAuthUnavailable({ step: "token", cause }))
    )
    // A server may keep the refresh token it issued before and leave it out (RFC 6749 section 6).
    const refreshToken = yield* Effect.fromOption(
      Option.orElse(Option.map(Option.fromNullishOr(tokens.refresh_token), Redacted.make), () => previousRefreshToken),
      () => new SilpoAuthUnavailable({ step: "token", cause: "No refresh token" })
    )
    const now = yield* DateTime.now
    return {
      accessToken: Redacted.make(tokens.access_token),
      refreshToken,
      expiresAt: DateTime.addDuration(
        now,
        tokens.expires_in === undefined ? defaultLifetime : Duration.seconds(tokens.expires_in)
      ),
      scope: tokens.scope ?? form["scope"] ?? ""
    } satisfies SilpoTokens
  })

/** Exchanges an authorization code for tokens, with the verifier that started it. */
export const exchangeCode = (input: {
  readonly server: AuthorizationServer
  readonly clientId: string
  readonly redirectUri: string
  readonly resource: string
  readonly code: string
  readonly codeVerifier: string
}) =>
  tokenRequest(
    input.server,
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
      resource: input.resource
    },
    Option.none()
  )

/** Uses a refresh token once. Silpo may rotate it, so the result must be stored before anything else. */
export const refreshTokens = (input: {
  readonly server: AuthorizationServer
  readonly clientId: string
  readonly resource: string
  readonly refreshToken: Redacted.Redacted
}) =>
  tokenRequest(
    input.server,
    {
      grant_type: "refresh_token",
      refresh_token: Redacted.value(input.refreshToken),
      client_id: input.clientId,
      resource: input.resource
    },
    Option.some(input.refreshToken)
  )
