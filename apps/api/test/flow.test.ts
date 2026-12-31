import { assert, describe, it } from "@effect/vitest"
import { Option, Result } from "effect"
import { escapeHtml } from "../src/http/Html.ts"
import { isAllowedOrigin } from "../src/http/Security.ts"
import {
  authorizationUrl,
  type CallbackParams,
  checkCallback,
  checkClaims,
  codeChallenge,
  displayNameOf,
  localeFromAcceptLanguage,
  returnPath
} from "../src/oidc/Flow.ts"
import { isSecureOrLoopback } from "../src/Settings.ts"
import { hashToken, isTokenShape, sameSecret } from "../src/Tokens.ts"

const state = "c3RhdGUtc3RhdGUtc3RhdGUtc3RhdGUtc3RhdGUtc3Rh"
const issuer = "https://auth.example.org"

const callback = (params: Partial<Record<keyof CallbackParams, string>>): CallbackParams => ({
  code: Option.fromNullishOr(params.code),
  state: Option.fromNullishOr(params.state),
  iss: Option.fromNullishOr(params.iss),
  error: Option.fromNullishOr(params.error)
})

describe("PKCE", () => {
  it("derives the S256 challenge of RFC 7636, appendix B", () => {
    assert.strictEqual(
      codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    )
  })

  it("sends the code flow request with S256, state and nonce, and never the verifier", () => {
    const url = new URL(
      authorizationUrl({
        authorizationEndpoint: "https://auth.example.org/api/oidc/authorization?existing=1",
        clientId: "refood",
        redirectUrl: "https://refood.example/auth/callback",
        state,
        nonce: "nonce-value",
        codeVerifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
      })
    )
    assert.strictEqual(url.origin + url.pathname, "https://auth.example.org/api/oidc/authorization")
    assert.deepStrictEqual(Object.fromEntries(url.searchParams), {
      existing: "1",
      response_type: "code",
      client_id: "refood",
      redirect_uri: "https://refood.example/auth/callback",
      scope: "openid profile",
      state,
      nonce: "nonce-value",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256"
    })
  })
})

describe("the return path after signing in", () => {
  it("keeps a path on this app", () => {
    assert.strictEqual(returnPath(Option.some("/invite/abc?x=1")), "/invite/abc?x=1")
    assert.strictEqual(returnPath(Option.none()), "/")
  })

  it("refuses anything a browser could read as another origin", () => {
    for (const value of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/\tevil",
      "/a\\b",
      ""
    ]) {
      assert.strictEqual(returnPath(Option.some(value)), "/", value)
    }
  })
})

describe("the callback", () => {
  const expected = { state, issuer, issuerParameterRequired: true }

  it("hands over the code when state and iss match", () => {
    assert.deepStrictEqual(
      checkCallback(callback({ code: "the-code", state, iss: issuer }), expected),
      Result.succeed("the-code")
    )
  })

  it("refuses another browser's state, or none, before looking at anything else", () => {
    assert.deepStrictEqual(
      checkCallback(callback({ code: "c", state: `${state}x`, iss: issuer }), expected),
      Result.fail("StateMismatch")
    )
    assert.deepStrictEqual(
      checkCallback(callback({ code: "c", iss: "https://other.example" }), expected),
      Result.fail("StateMismatch")
    )
  })

  it("refuses a response from another issuer, or without iss when the provider promised it (RFC 9207)", () => {
    assert.deepStrictEqual(
      checkCallback(callback({ code: "c", state, iss: "https://auth.example.org.evil.example" }), expected),
      Result.fail("IssuerMismatch")
    )
    assert.deepStrictEqual(checkCallback(callback({ code: "c", state }), expected), Result.fail("IssuerMismatch"))
    assert.deepStrictEqual(
      checkCallback(callback({ code: "c", state }), { ...expected, issuerParameterRequired: false }),
      Result.succeed("c")
    )
    assert.deepStrictEqual(
      checkCallback(callback({ code: "c", state, iss: "https://other.example" }), {
        ...expected,
        issuerParameterRequired: false
      }),
      Result.fail("IssuerMismatch")
    )
  })

  it("reports the provider's refusal and a missing code", () => {
    assert.deepStrictEqual(
      checkCallback(callback({ error: "access_denied", state, iss: issuer }), expected),
      Result.fail("ProviderDeclined")
    )
    assert.deepStrictEqual(checkCallback(callback({ state, iss: issuer }), expected), Result.fail("MissingCode"))
  })
})

describe("ID token claims", () => {
  const expected = { nonce: "the-nonce", clientId: "refood" }

  it("signs in the subject with its name and locale", () => {
    assert.deepStrictEqual(
      checkClaims({ sub: "u-1", nonce: "the-nonce", aud: "refood", name: "Олена Коваль", locale: "uk-UA" }, expected),
      Result.succeed({ subject: "u-1", displayName: "Олена Коваль", locale: Option.some("uk" as const) })
    )
  })

  it("refuses a token for another sign-in, without a subject, or for another authorized party", () => {
    assert.deepStrictEqual(checkClaims({ sub: "u-1", nonce: "other" }, expected), Result.fail("NonceMismatch"))
    assert.deepStrictEqual(checkClaims({ sub: "u-1" }, expected), Result.fail("NonceMismatch"))
    assert.deepStrictEqual(checkClaims({ nonce: "the-nonce" }, expected), Result.fail("MissingSubject"))
    assert.deepStrictEqual(
      checkClaims({ sub: "u-1", nonce: "the-nonce", aud: ["refood", "other"] }, expected),
      Result.fail("WrongAuthorizedParty")
    )
    assert.deepStrictEqual(
      checkClaims({ sub: "u-1", nonce: "the-nonce", aud: ["refood", "other"], azp: "refood" }, expected),
      Result.succeed({ subject: "u-1", displayName: "Member", locale: Option.none() })
    )
  })

  it("clips a long name without splitting a letter, and falls back to the user name", () => {
    const long = "й".repeat(100)
    assert.isAtMost(displayNameOf({ name: long }).length, 80)
    assert.strictEqual(displayNameOf({ name: "  ", preferred_username: "olena" }), "olena")
  })

  it("picks Ukrainian for a browser that prefers it", () => {
    assert.strictEqual(localeFromAcceptLanguage(Option.some("uk-UA,uk;q=0.9,en;q=0.8")), "uk")
    assert.strictEqual(localeFromAcceptLanguage(Option.some("en-GB,uk;q=0.5")), "en")
    assert.strictEqual(localeFromAcceptLanguage(Option.none()), "en")
  })
})

describe("request checks", () => {
  it("lets a write through only from the app's own origin", () => {
    const app = "https://refood.example"
    assert.isTrue(isAllowedOrigin("GET", undefined, app))
    assert.isTrue(isAllowedOrigin("POST", app, app))
    assert.isFalse(isAllowedOrigin("POST", undefined, app))
    assert.isFalse(isAllowedOrigin("DELETE", "https://evil.example", app))
    assert.isFalse(isAllowedOrigin("post", "null", app))
  })

  it("trusts https addresses, and http only on this machine", () => {
    assert.isTrue(isSecureOrLoopback(new URL("https://auth.example.org")))
    assert.isTrue(isSecureOrLoopback(new URL("http://127.0.0.1:9091")))
    assert.isFalse(isSecureOrLoopback(new URL("http://auth.example.org")))
  })

  it("escapes text put into a page", () => {
    assert.strictEqual(
      escapeHtml(`<script>"x" & 'y'</script>`),
      "&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;"
    )
  })

  it("stores hashes of well-formed tokens and compares secrets fully", () => {
    assert.isTrue(isTokenShape("a".repeat(43)))
    assert.isFalse(isTokenShape("a".repeat(42)))
    assert.isFalse(isTokenShape(`${"a".repeat(42)}/`))
    assert.strictEqual(hashToken("x").length, 64)
    assert.isTrue(sameSecret("same", "same"))
    assert.isFalse(sameSecret("same", "samf"))
  })
})
