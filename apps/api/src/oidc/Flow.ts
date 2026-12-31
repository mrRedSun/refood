import { clipText, type Locale } from "@refood/domain"
import { Option, Result } from "effect"
import { createHash } from "node:crypto"
import { sameSecret } from "../Tokens.ts"

/**
 * The pure half of signing in with OIDC: the authorization request, the checks on the callback,
 * and the checks on the ID token's claims that the JOSE library does not make. The effectful half
 * is `OidcClient`.
 */

/** The PKCE S256 challenge for a verifier (RFC 7636, section 4.2). */
export const codeChallenge = (verifier: string): string =>
  createHash("sha256").update(verifier, "ascii").digest("base64url")

export interface AuthorizationRequest {
  readonly authorizationEndpoint: string
  readonly clientId: string
  readonly redirectUrl: string
  readonly state: string
  readonly nonce: string
  readonly codeVerifier: string
}

/** The scopes refood asks for: the subject, a name to show, and nothing more. */
export const scopes = ["openid", "profile"] as const

/** The URL that sends the browser to the provider: authorization code flow with PKCE S256, `state` and `nonce`. */
export const authorizationUrl = (request: AuthorizationRequest): string => {
  const url = new URL(request.authorizationEndpoint)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", request.clientId)
  url.searchParams.set("redirect_uri", request.redirectUrl)
  url.searchParams.set("scope", scopes.join(" "))
  url.searchParams.set("state", request.state)
  url.searchParams.set("nonce", request.nonce)
  url.searchParams.set("code_challenge", codeChallenge(request.codeVerifier))
  url.searchParams.set("code_challenge_method", "S256")
  return url.href
}

const hasControlOrBackslash = (value: string): boolean =>
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f || char === "\\"
  })

/**
 * The path to return to after signing in or connecting an account. Only a path on this app is
 * accepted; anything that a browser could read as another origin (`//host`, `/\host`, a scheme)
 * becomes `fallback`.
 */
export const returnPath = (raw: Option.Option<string>, fallback = "/"): string =>
  Option.match(raw, {
    onNone: () => fallback,
    onSome: (value) =>
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.startsWith("/\\") &&
      !hasControlOrBackslash(value) &&
      value.length <= 512
        ? value
        : fallback
  })

/** The query parameters of the callback that matter to the flow. */
export interface CallbackParams {
  readonly code: Option.Option<string>
  readonly state: Option.Option<string>
  readonly iss: Option.Option<string>
  readonly error: Option.Option<string>
}

/**
 * Why a callback cannot complete a sign-in. The provider's own error text is untrusted input, so
 * only which case it was is kept and logged.
 *
 * - `StateMismatch`: `state` is missing or is not the one this browser's sign-in started with.
 * - `IssuerMismatch`: `iss` names another issuer, or is missing although the provider promised it (RFC 9207).
 * - `ProviderDeclined`: the provider answered with an error, such as `access_denied`.
 * - `MissingCode`: no authorization code.
 */
export type CallbackRefusal = "StateMismatch" | "IssuerMismatch" | "ProviderDeclined" | "MissingCode"

/**
 * Checks a callback against the sign-in that this browser started. The order matters: `state`
 * first, so nothing from a forged callback is believed; then `iss` (RFC 9207), so a code from a
 * mixed-up issuer is never sent anywhere; then the provider's error, then the code.
 */
export const checkCallback = (
  params: CallbackParams,
  expected: { readonly state: string; readonly issuer: string; readonly issuerParameterRequired: boolean }
): Result.Result<string, CallbackRefusal> => {
  if (Option.isNone(params.state) || !sameSecret(params.state.value, expected.state)) {
    return Result.fail("StateMismatch")
  }
  const issuerOk = Option.match(params.iss, {
    onNone: () => !expected.issuerParameterRequired,
    onSome: (iss) => iss === expected.issuer
  })
  if (!issuerOk) {
    return Result.fail("IssuerMismatch")
  }
  if (Option.isSome(params.error)) {
    return Result.fail("ProviderDeclined")
  }
  return Option.match(params.code, {
    onNone: () => Result.fail("MissingCode"),
    onSome: (code) => (code.length > 0 ? Result.succeed(code) : Result.fail("MissingCode"))
  })
}

/** Claims of an ID token after its signature, issuer, audience and lifetime have been verified. */
export interface IdTokenClaims {
  readonly sub?: unknown
  readonly nonce?: unknown
  readonly aud?: unknown
  readonly azp?: unknown
  readonly name?: unknown
  readonly preferred_username?: unknown
  readonly locale?: unknown
}

/** Who signed in, from a verified ID token. */
export interface VerifiedIdentity {
  readonly subject: string
  readonly displayName: string
  readonly locale: Option.Option<Locale>
}

/** Why verified claims still do not sign anyone in. */
export type ClaimsRefusal = "NonceMismatch" | "MissingSubject" | "WrongAuthorizedParty"

const nonEmptyString = (value: unknown): Option.Option<string> =>
  typeof value === "string" && value.trim().length > 0 ? Option.some(value.trim()) : Option.none()

/** A name to show, clipped to what the database accepts without splitting a letter. */
export const displayNameOf = (claims: IdTokenClaims): string =>
  clipText(
    Option.getOrElse(
      Option.orElse(nonEmptyString(claims.name), () => nonEmptyString(claims.preferred_username)),
      () => "Member"
    ),
    80,
    { measure: "utf16" }
  ).trim() || "Member"

const localeOf = (value: unknown): Option.Option<Locale> =>
  Option.flatMap(nonEmptyString(value), (locale) => {
    const language = locale.toLowerCase().split(/[-_]/u)[0]
    return language === "uk"
      ? Option.some("uk" as const)
      : language === "en"
        ? Option.some("en" as const)
        : Option.none()
  })

/**
 * The checks OIDC Core (section 3.1.3.7) asks for beyond signature, `iss`, `aud` and `exp`: the
 * `nonce` this sign-in sent, a subject, and `azp` when the token has more than one audience.
 */
export const checkClaims = (
  claims: IdTokenClaims,
  expected: { readonly nonce: string; readonly clientId: string }
): Result.Result<VerifiedIdentity, ClaimsRefusal> => {
  const nonce = nonEmptyString(claims.nonce)
  if (Option.isNone(nonce) || !sameSecret(nonce.value, expected.nonce)) {
    return Result.fail("NonceMismatch")
  }
  if (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== expected.clientId) {
    return Result.fail("WrongAuthorizedParty")
  }
  if (claims.azp !== undefined && claims.azp !== expected.clientId) {
    return Result.fail("WrongAuthorizedParty")
  }
  // The subject is compared exactly as the provider sent it, never trimmed.
  if (typeof claims.sub !== "string" || claims.sub.length === 0 || claims.sub.length > 255) {
    return Result.fail("MissingSubject")
  }
  return Result.succeed({ subject: claims.sub, displayName: displayNameOf(claims), locale: localeOf(claims.locale) })
}

/** The locale to use before a Member is known: Ukrainian when the browser prefers it, English otherwise. */
export const localeFromAcceptLanguage = (header: Option.Option<string>): Locale =>
  Option.match(header, {
    onNone: () => "en",
    onSome: (value) => {
      const first = value.split(",")[0]?.trim().toLowerCase() ?? ""
      return first.startsWith("uk") ? "uk" : "en"
    }
  })
