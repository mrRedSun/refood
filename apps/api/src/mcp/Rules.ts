import { McpScope, mcpScopes } from "@refood/domain"
import { DateTime, Duration, Option, Result, Schema } from "effect"
import { codeChallenge } from "../oidc/Flow.ts"
import { sameSecret } from "../Tokens.ts"

/** The pure rules of the MCP authorization server. */

export const accessTokenLifetime = Duration.minutes(15)
export const refreshTokenLifetime = Duration.days(30)
export const codeLifetime = Duration.minutes(1)
export const consentLifetime = Duration.minutes(10)
export const unusedRegistrationLifetime = Duration.hours(24)
export const personalTokenPrefix = "refood_pat_"

/** Asked for when a client names no scope. */
export const defaultScopes: readonly McpScope[] = ["recipes:read", "plan:read", "household:read"]

/** Offered on every consent screen, never ticked: destructive tools for a client the server cannot mark. */
export const destructiveScope: McpScope = "refood:destructive"

const loopback = new Set(["127.0.0.1", "[::1]", "localhost"])
const forbiddenSchemes = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "ws:", "wss:"])

/** Free of control characters and direction overrides, which Postgres or the consent screen would choke on. */
export const isPlainText = (value: string): boolean => !/[\p{Cc}\p{Bidi_Control}]/u.test(value)

/**
 * A redirect URI a client may register: `https`, `http` to this machine, or a native app's own
 * scheme, with no fragment or credentials.
 */
export const isAllowedRedirectUri = (value: string): boolean => {
  if (value.length > 2000 || value.includes("#") || !isPlainText(value) || !URL.canParse(value)) {
    return false
  }
  const url = new URL(value)
  if (url.username !== "" || url.password !== "" || forbiddenSchemes.has(url.protocol)) {
    return false
  }
  return url.protocol !== "http:" || loopback.has(url.hostname)
}

const withoutPort = (value: string): string => {
  const url = new URL(value)
  url.port = ""
  return url.href
}

/** Exact match, except that a loopback `http` redirect may use any port (RFC 8252, section 7.3). */
export const redirectUriMatches = (registered: string, requested: string): boolean => {
  if (registered === requested) {
    return isAllowedRedirectUri(requested)
  }
  if (!isAllowedRedirectUri(requested) || !URL.canParse(registered)) {
    return false
  }
  const url = new URL(requested)
  return url.protocol === "http:" && loopback.has(url.hostname) && withoutPort(registered) === withoutPort(requested)
}

/** RFC 7636: the S256 challenge of the verifier is the one the authorization request carried. */
export const verifiesPkce = (verifier: string, challenge: string): boolean =>
  /^[A-Za-z0-9._~-]{43,128}$/u.test(verifier) && sameSecret(codeChallenge(verifier), challenge)

/** The OAuth error codes sent back to a client. */
export type OAuthError =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "invalid_scope"
  | "invalid_target"
  | "unsupported_response_type"
  | "unsupported_grant_type"
  | "access_denied"

const isScope = Schema.is(McpScope)

export const parseScopes = (scope: Option.Option<string>): Result.Result<readonly McpScope[], OAuthError> => {
  const names = Option.getOrElse(scope, () => "")
    .split(" ")
    .filter((name) => name !== "")
  if (names.length === 0) {
    return Result.succeed(defaultScopes)
  }
  return names.every(isScope) ? Result.succeed([...new Set(names)]) : Result.fail("invalid_scope")
}

/** Every scope the consent screen lists: those asked for, and the destructive one. */
export const offeredScopes = (requested: readonly McpScope[]): readonly McpScope[] =>
  mcpScopes.filter((scope) => scope === destructiveScope || requested.includes(scope))

/** The parameters of an authorization request beyond the client and its redirect URI. */
export interface AuthorizeParams {
  readonly responseType: Option.Option<string>
  readonly codeChallenge: Option.Option<string>
  readonly codeChallengeMethod: Option.Option<string>
  readonly resource: Option.Option<string>
  readonly scope: Option.Option<string>
}

/** `code` with PKCE S256 for `/mcp`, and nothing else. */
export const checkAuthorizeParams = (
  params: AuthorizeParams,
  mcpResource: string
): Result.Result<{ readonly codeChallenge: string; readonly scopes: readonly McpScope[] }, OAuthError> => {
  if (!Option.contains(params.responseType, "code")) {
    return Result.fail("unsupported_response_type")
  }
  const challenge = Option.filter(params.codeChallenge, (value) => /^[A-Za-z0-9_-]{43}$/u.test(value))
  if (Option.isNone(challenge) || !Option.contains(params.codeChallengeMethod, "S256")) {
    return Result.fail("invalid_request")
  }
  if (!Option.contains(params.resource, mcpResource)) {
    return Result.fail("invalid_target")
  }
  return Result.map(parseScopes(params.scope), (scopes) => ({ codeChallenge: challenge.value, scopes }))
}

/**
 * What presenting a code or refresh token leads to. A second presentation means someone else holds
 * a copy, so the whole grant is revoked.
 */
export type Redemption = "Issue" | "Refuse" | "RevokeGrant"

export const redemption = (
  presented: {
    readonly reused: boolean
    readonly expiresAt: DateTime.Utc
    readonly grant: { readonly clientId: string; readonly resource: string; readonly revoked: boolean }
  },
  expected: { readonly clientId: string; readonly resource: string; readonly now: DateTime.Utc }
): Redemption => {
  if (presented.reused) {
    return "RevokeGrant"
  }
  const usable =
    !presented.grant.revoked &&
    presented.grant.clientId === expected.clientId &&
    presented.grant.resource === expected.resource &&
    DateTime.isLessThan(expected.now, presented.expiresAt)
  return usable ? "Issue" : "Refuse"
}

/** A `client_id` that names a Client ID Metadata Document: an `https` URL with a path, written plainly. */
export const isMetadataClientId = (value: string): boolean => {
  if (value.length > 500 || !URL.canParse(value)) {
    return false
  }
  const url = new URL(value)
  return (
    url.protocol === "https:" &&
    url.href === value &&
    url.pathname !== "/" &&
    url.hash === "" &&
    url.username === "" &&
    url.password === ""
  )
}
