import { sessionCookie } from "@refood/domain"
import { Duration, Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { signInLifetime } from "../WebSessions.ts"

/** The cookie that ties a sign-in in progress to the browser that started it. */
export const signInCookieName = "__Host-refood_sign_in"
export const sessionCookieName = sessionCookie.key

/**
 * Both cookies are `HttpOnly`, `Secure` and `SameSite=Lax`, on every path of this exact origin
 * (the `__Host-` prefix forbids a `Domain`). `Lax` still sends them on the provider's top-level
 * redirect back to the callback, and never on a cross-site form post.
 */
const options = (maxAge: Duration.Duration) =>
  ({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge }) as const

export const setSessionCookie = (token: string, lifetime: Duration.Duration) =>
  HttpServerResponse.setCookieUnsafe(sessionCookieName, token, options(lifetime))

export const setSignInCookie = (token: string) =>
  HttpServerResponse.setCookieUnsafe(signInCookieName, token, options(signInLifetime))

export const clearCookie = (name: string) => HttpServerResponse.setCookieUnsafe(name, "", options(Duration.zero))

/** A cookie of the current request. */
export const readCookie = (name: string) =>
  Effect.map(HttpServerRequest.HttpServerRequest, (request) => Option.fromNullishOr(request.cookies[name]))
