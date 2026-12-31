import { type AuthorizationRequest, McpAuthRepository } from "@refood/db"
import { McpScope, mcpScopes, type SignedInMember } from "@refood/domain"
import { ByteSize, DateTime, Duration, Effect, Layer, Option, Result, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpIncomingMessage, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { randomUUID } from "node:crypto"
import { readCookie, sessionCookieName } from "../http/Cookies.ts"
import { escapeHtml, htmlPage, page } from "../http/Html.ts"
import { messages } from "../http/Messages.ts"
import { localeFromAcceptLanguage } from "../oidc/Flow.ts"
import { ApiSettings } from "../Settings.ts"
import { hashToken, isTokenShape, newToken, sameSecret } from "../Tokens.ts"
import { WebSessions } from "../WebSessions.ts"
import { ClientName, McpClients, RedirectUris } from "./Clients.ts"
import { mcpResource, McpTokens } from "./McpTokens.ts"
import { makeRateLimit } from "./RateLimit.ts"
import {
  accessTokenLifetime,
  checkAuthorizeParams,
  codeLifetime,
  consentLifetime,
  type OAuthError,
  offeredScopes,
  redemption,
  redirectUriMatches,
  refreshTokenLifetime,
  unusedRegistrationLifetime,
  verifiesPkce,
  destructiveScope,
  isPlainText
} from "./Rules.ts"

/** Paths that other programs call with their own credentials and no cookie, so the origin rule does not apply. */
export const machinePaths: ReadonlySet<string> = new Set(["/mcp", "/oauth/register", "/oauth/token"])

const maxBodyBytes = 16_384

const Registration = Schema.Struct({
  client_name: Schema.optionalKey(ClientName),
  redirect_uris: RedirectUris,
  token_endpoint_auth_method: Schema.optionalKey(Schema.Literal("none"))
})

const noStore = { "cache-control": "no-store" } as const

const json = (body: Readonly<Record<string, unknown>>, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: noStore })

const oauthError = (error: OAuthError | "invalid_redirect_uri" | "invalid_client_metadata", status = 400) =>
  json({ error }, status)

const tooMany = json({ error: "temporarily_unavailable" }, 429)

const searchParams = (request: HttpServerRequest.HttpServerRequest) =>
  new URL(request.url, "http://refood.invalid").searchParams

const optional = (params: URLSearchParams, name: string) => Option.fromNullishOr(params.get(name))

/** The request body; none when it is larger than the limit or cannot be read. */
const bodyText = HttpServerRequest.HttpServerRequest.pipe(
  Effect.flatMap((request) => request.text),
  Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(maxBodyBytes)),
  Effect.option
)

const form = Effect.map(
  bodyText,
  Option.map((body) => new URLSearchParams(body))
)

/** Sends the browser back to the client, with `iss` so it can tell which server answered (RFC 9207). */
const backToClient = (
  redirectUri: string,
  issuer: string,
  state: Option.Option<string>,
  result: { readonly code: string } | { readonly error: OAuthError }
) => {
  const url = new URL(redirectUri)
  for (const [name, value] of Object.entries(result)) {
    url.searchParams.set(name, value)
  }
  if (Option.isSome(state)) {
    url.searchParams.set("state", state.value)
  }
  url.searchParams.set("iss", issuer)
  return HttpServerResponse.redirect(url.href, { status: 303, headers: noStore })
}

/** The CSP source for a redirect URI: browsers apply `form-action` to the redirect after a form post too. */
const formTarget = (redirectUri: string): string => {
  const url = new URL(redirectUri)
  return url.origin === "null" ? url.protocol : url.origin
}

/** Binds the consent form to the session that was shown it. */
const csrfToken = (session: string, request: string) => hashToken(`consent.${session}.${request}`)

/** The OAuth 2.1 authorization server for MCP, and `/mcp` itself as a stub until the tools arrive. */
export const McpRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* ApiSettings
    const sessions = yield* WebSessions
    const repository = yield* McpAuthRepository
    const clients = yield* McpClients
    const tokens = yield* McpTokens
    const random = yield* Effect.context<SecureRandom.SecureRandom>()
    const token = Effect.provideContext(newToken, random)

    const issuer = settings.origin
    const resource = mcpResource(settings.origin)
    const resourceMetadataUrl = `${issuer}/.well-known/oauth-protected-resource/mcp`
    const registrationLimit = makeRateLimit(10)
    const authorizeLimit = makeRateLimit(60)

    const address = (request: HttpServerRequest.HttpServerRequest) => {
      const forwarded = request.headers["x-forwarded-for"]?.split(",").at(-1)?.trim()
      return settings.trustProxy && forwarded !== undefined
        ? forwarded
        : Option.getOrElse(request.remoteAddress, () => "unknown")
    }

    const resourceMetadata = json({
      resource,
      authorization_servers: [issuer],
      scopes_supported: mcpScopes,
      bearer_methods_supported: ["header"]
    })

    const metadata = json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      scopes_supported: mcpScopes,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      op_policy_uri: `${issuer}/privacy`,
      op_tos_uri: `${issuer}/terms`
    })

    const register = HttpRouter.add("POST", "/oauth/register", (request) =>
      Effect.gen(function* () {
        if (!(yield* registrationLimit(address(request)))) {
          return tooMany
        }
        const body = Option.getOrElse(yield* bodyText, () => "")
        const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Registration))(body).pipe(Effect.option)
        if (Option.isNone(parsed)) {
          return oauthError("invalid_client_metadata")
        }
        const client = {
          clientId: randomUUID(),
          clientName: parsed.value.client_name ?? "MCP client",
          redirectUris: parsed.value.redirect_uris
        }
        const now = yield* DateTime.now
        yield* repository.registerClient(client, DateTime.addDuration(now, unusedRegistrationLifetime))
        return json(
          {
            client_id: client.clientId,
            client_name: client.clientName,
            redirect_uris: client.redirectUris,
            token_endpoint_auth_method: "none"
          },
          201
        )
      })
    )

    const locale = (request: HttpServerRequest.HttpServerRequest) =>
      localeFromAcceptLanguage(Option.fromNullishOr(request.headers["accept-language"]))

    const authorize = HttpRouter.add("GET", "/oauth/authorize", (request) =>
      Effect.gen(function* () {
        const text = messages[locale(request)]
        if (!(yield* authorizeLimit(address(request)))) {
          return tooMany
        }
        const params = searchParams(request)
        const clientId = params.get("client_id") ?? ""
        const redirectUri = params.get("redirect_uri") ?? ""
        const client = yield* clients.find(clientId)
        // Until the client and its redirect URI are known good, nothing is sent to that address.
        if (
          Option.isNone(client) ||
          !client.value.redirectUris.some((registered) => redirectUriMatches(registered, redirectUri))
        ) {
          return page(locale(request), text.clientRefused, [], 400)
        }
        const state = optional(params, "state")
        if (Option.exists(state, (value) => value.length > 1000 || !isPlainText(value))) {
          return page(locale(request), text.clientRefused, [], 400)
        }
        const checked = checkAuthorizeParams(
          {
            responseType: optional(params, "response_type"),
            codeChallenge: optional(params, "code_challenge"),
            codeChallengeMethod: optional(params, "code_challenge_method"),
            resource: optional(params, "resource"),
            scope: optional(params, "scope")
          },
          resource
        )
        if (Result.isFailure(checked)) {
          return backToClient(redirectUri, issuer, state, { error: checked.failure })
        }
        const handle = yield* token
        yield* repository.saveRequest(hashToken(handle), {
          clientId,
          clientName: client.value.clientName,
          redirectUri,
          state,
          codeChallenge: checked.success.codeChallenge,
          scopes: checked.success.scopes,
          resource,
          expiresAt: DateTime.addDuration(yield* DateTime.now, consentLifetime)
        })
        return HttpServerResponse.redirect(`/oauth/consent/${handle}`, { status: 302, headers: noStore })
      })
    )

    const consentPage = (
      member: SignedInMember,
      pending: AuthorizationRequest,
      csrf: string
    ): HttpServerResponse.HttpServerResponse => {
      const text = messages[member.locale].consent
      const metadataHost = URL.canParse(pending.clientId) ? new URL(pending.clientId).host : text.registered
      const redirect = new URL(pending.redirectUri)
      const boxes = offeredScopes(pending.scopes)
        .map(
          (scope) =>
            `<label><input type="checkbox" name="scope" value="${scope}"${scope === destructiveScope ? "" : " checked"}> ${escapeHtml(text.scopes[scope])}</label>`
        )
        .join("")
      return htmlPage(
        member.locale,
        text.title,
        `<h1>${escapeHtml(text.heading(pending.clientName))}</h1>
<p>${escapeHtml(text.identifiedBy)} <strong>${escapeHtml(metadataHost)}</strong><br>
${escapeHtml(text.returnsTo)} <strong>${escapeHtml(redirect.host === "" ? redirect.protocol : redirect.host)}</strong></p>
<form method="post"><input type="hidden" name="csrf" value="${csrf}">${boxes}
<div class="actions"><button type="submit" name="decision" value="allow">${escapeHtml(text.allow)}</button>
<button type="submit" name="decision" value="deny" class="action">${escapeHtml(text.deny)}</button></div></form>`,
        { formTargets: [formTarget(pending.redirectUri)] }
      )
    }

    /** The pending request and the signed-in Member, or the response that says why there is none. */
    const consentContext = Effect.gen(function* () {
      const params = yield* HttpRouter.params
      const handle = params["request"] ?? ""
      const session = Option.getOrElse(yield* readCookie(sessionCookieName), () => "")
      const member = yield* sessions.current(session)
      if (Option.isNone(member)) {
        const returnTo = isTokenShape(handle) ? `/oauth/consent/${handle}` : "/"
        return Result.fail(
          HttpServerResponse.redirect(`/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`, {
            status: 303,
            headers: noStore
          })
        )
      }
      return Result.succeed({ handle, session, member: member.value })
    })

    const expired = (request: HttpServerRequest.HttpServerRequest) =>
      page(locale(request), messages[locale(request)].consentExpired, [], 400)

    const showConsent = HttpRouter.add(
      "GET",
      "/oauth/consent/:request",
      (request) =>
        Effect.gen(function* () {
          const context = yield* consentContext
          if (Result.isFailure(context)) {
            return context.failure
          }
          const { handle, session, member } = context.success
          const pending = yield* repository.findRequest(hashToken(handle))
          return Option.isNone(pending)
            ? expired(request)
            : consentPage(member, pending.value, csrfToken(session, handle))
        }),
      { redactedParams: ["request"] }
    )

    const answerConsent = HttpRouter.add(
      "POST",
      "/oauth/consent/:request",
      (request) =>
        Effect.gen(function* () {
          const context = yield* consentContext
          if (Result.isFailure(context)) {
            return context.failure
          }
          const { handle, session, member } = context.success
          const body = yield* form
          if (Option.isNone(body) || !sameSecret(body.value.get("csrf") ?? "", csrfToken(session, handle))) {
            return expired(request)
          }
          const taken = yield* repository.takeRequest(hashToken(handle))
          if (Option.isNone(taken)) {
            return expired(request)
          }
          const pending = taken.value
          const ticked = body.value.getAll("scope").filter(Schema.is(McpScope))
          const scopes = offeredScopes(pending.scopes).filter((scope) => ticked.includes(scope))
          if (body.value.get("decision") !== "allow" || scopes.length === 0) {
            return backToClient(pending.redirectUri, issuer, pending.state, { error: "access_denied" })
          }
          const code = yield* token
          yield* repository.createGrant({
            memberId: member.id,
            request: pending,
            scopes,
            codeHash: hashToken(code),
            codeExpiresAt: DateTime.addDuration(yield* DateTime.now, codeLifetime)
          })
          return backToClient(pending.redirectUri, issuer, pending.state, { code })
        }),
      { redactedParams: ["request"] }
    )

    const tokenEndpoint = HttpRouter.add(
      "POST",
      "/oauth/token",
      Effect.gen(function* () {
        const body = yield* form
        if (Option.isNone(body)) {
          return oauthError("invalid_request")
        }
        const params = body.value
        const grantType = params.get("grant_type")
        if (grantType !== "authorization_code" && grantType !== "refresh_token") {
          return oauthError("unsupported_grant_type")
        }
        // Checked before anything is redeemed, so a request without it spends nothing.
        if (params.get("resource") !== resource) {
          return oauthError("invalid_target")
        }
        const expected = { clientId: params.get("client_id") ?? "", resource, now: yield* DateTime.now }

        const redeemed =
          grantType === "authorization_code"
            ? Option.map(yield* repository.redeemCode(hashToken(params.get("code") ?? "")), (presented) => ({
                presented,
                proven:
                  params.get("redirect_uri") === presented.redirectUri &&
                  verifiesPkce(params.get("code_verifier") ?? "", presented.codeChallenge)
              }))
            : Option.map(
                yield* repository.redeemRefreshToken(hashToken(params.get("refresh_token") ?? "")),
                (presented) => ({ presented, proven: true })
              )
        if (Option.isNone(redeemed)) {
          return oauthError("invalid_grant")
        }
        const { presented, proven } = redeemed.value
        const outcome = redemption(presented, expected)
        if (outcome === "RevokeGrant") {
          yield* repository.revokeGrant(presented.grant.id)
          yield* Effect.logWarning("Grant revoked after a code or refresh token was presented again").pipe(
            Effect.annotateLogs({ grantId: presented.grant.id })
          )
        }
        if (outcome !== "Issue" || !proven) {
          return oauthError("invalid_grant")
        }
        const [access, refresh] = yield* Effect.all([token, token])
        yield* repository.issueTokens(presented.grant.id, {
          accessHash: hashToken(access),
          accessExpiresAt: DateTime.addDuration(expected.now, accessTokenLifetime),
          refreshHash: hashToken(refresh),
          refreshExpiresAt: DateTime.addDuration(expected.now, refreshTokenLifetime)
        })
        return json({
          access_token: access,
          token_type: "Bearer",
          expires_in: Duration.toSeconds(accessTokenLifetime),
          refresh_token: refresh,
          scope: presented.grant.scopes.join(" ")
        })
      })
    )

    const unauthorized = (error: Option.Option<string>) =>
      HttpServerResponse.empty({
        status: 401,
        headers: {
          "www-authenticate": `Bearer resource_metadata="${resourceMetadataUrl}"${Option.match(error, {
            onNone: () => "",
            onSome: (value) => `, error="${value}"`
          })}`
        }
      })

    /** A stub that echoes the caller, until `packages/mcp-server` serves the tools here. */
    const mcp = HttpRouter.add("*", "/mcp", (request) =>
      Effect.gen(function* () {
        const bearer = /^Bearer ([\w-]+)$/iu.exec(request.headers["authorization"] ?? "")?.[1]
        if (bearer === undefined) {
          return unauthorized(Option.none())
        }
        const caller = yield* tokens.verify(bearer)
        return Option.isNone(caller)
          ? unauthorized(Option.some("invalid_token"))
          : json({
              memberId: caller.value.memberId,
              clientId: Option.getOrNull(caller.value.clientId),
              scopes: caller.value.scopes
            })
      })
    )

    return Layer.mergeAll(
      HttpRouter.add("GET", "/.well-known/oauth-protected-resource", resourceMetadata),
      HttpRouter.add("GET", "/.well-known/oauth-protected-resource/mcp", resourceMetadata),
      HttpRouter.add("GET", "/.well-known/oauth-authorization-server", metadata),
      register,
      authorize,
      showConsent,
      answerConsent,
      tokenEndpoint,
      mcp
    )
  })
)
