import { InviteRepository } from "@refood/db"
import { checkOneTimeToken, type Locale, type SignedInMember } from "@refood/domain"
import { DateTime, Effect, Layer, Option, Result } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { localeFromAcceptLanguage, returnPath } from "../oidc/Flow.ts"
import { ApiSettings } from "../Settings.ts"
import { hashToken, isTokenShape } from "../Tokens.ts"
import { WebSessions } from "../WebSessions.ts"
import {
  clearCookie,
  readCookie,
  sessionCookieName,
  setSessionCookie,
  setSignInCookie,
  signInCookieName
} from "./Cookies.ts"
import { page } from "./Html.ts"
import { LegalRoutes } from "./Legal.ts"
import { messages } from "./Messages.ts"

const searchParam = (request: HttpServerRequest.HttpServerRequest, name: string) =>
  Option.fromNullishOr(new URL(request.url, "http://refood.invalid").searchParams.get(name))

const browserLocale = (request: HttpServerRequest.HttpServerRequest): Locale =>
  localeFromAcceptLanguage(Option.fromNullishOr(request.headers["accept-language"]))

const signInLocation = (returnTo: string) => `/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`

/** No-store on every redirect too: they can carry a session cookie. */
const redirect = (location: string, status: 302 | 303 = 302) =>
  HttpServerResponse.redirect(location, { status, headers: { "cache-control": "no-store" } })

/**
 * The pages and redirects that a browser navigates to, rendered by the api itself: signing in
 * through the provider, and the invite confirm page. They work without JavaScript.
 */
export const PageRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* ApiSettings
    const sessions = yield* WebSessions
    const invites = yield* InviteRepository

    const signedIn = Effect.gen(function* () {
      const token = yield* readCookie(sessionCookieName)
      return Option.isNone(token) ? Option.none<SignedInMember>() : yield* sessions.current(token.value)
    })

    const signInPage = HttpRouter.add("GET", "/auth/sign-in", (request) =>
      Effect.gen(function* () {
        const returnTo = searchParam(request, "returnTo")
        if (Option.isSome(yield* signedIn)) {
          return redirect(returnPath(returnTo))
        }
        const started = yield* sessions.start(returnTo)
        return redirect(started.location).pipe(setSignInCookie(started.browserToken))
      }).pipe(
        Effect.catchTag("OidcUnavailable", (error) =>
          Effect.logWarning("Sign-in could not start").pipe(
            Effect.annotateLogs({ step: error.step }),
            Effect.as(page(browserLocale(request), messages[browserLocale(request)].signInUnavailable, [], 503))
          )
        )
      )
    )

    const callback = HttpRouter.add("GET", "/auth/callback", (request) =>
      Effect.gen(function* () {
        const locale = browserLocale(request)
        const result = yield* Effect.result(
          sessions.finish({
            browserToken: yield* readCookie(signInCookieName),
            params: {
              code: searchParam(request, "code"),
              state: searchParam(request, "state"),
              iss: searchParam(request, "iss"),
              error: searchParam(request, "error")
            },
            fallbackLocale: locale
          })
        )
        if (Result.isSuccess(result)) {
          return redirect(result.success.returnTo).pipe(
            setSessionCookie(result.success.sessionToken, settings.sessionLifetime),
            clearCookie(signInCookieName)
          )
        }
        const failure = result.failure
        yield* Effect.logWarning("Sign-in did not complete").pipe(
          Effect.annotateLogs({
            error: failure._tag,
            ...(failure._tag === "SignInRefused" ? { reason: failure.reason } : {}),
            ...(failure._tag === "IdTokenRejected" ? { reason: failure.reason } : {}),
            ...(failure._tag === "OidcUnavailable" ? { step: failure.step } : {})
          })
        )
        const text =
          failure._tag === "OidcUnavailable" ? messages[locale].signInUnavailable : messages[locale].signInFailed
        return page(
          locale,
          text,
          [{ _tag: "Link", label: messages[locale].tryAgain, href: "/auth/sign-in" }],
          400
        ).pipe(clearCookie(signInCookieName))
      })
    )

    /** The token from the path, if it has the shape of one; anything else is not looked up. */
    const inviteToken = Effect.map(HttpRouter.params, (params) =>
      Option.filter(Option.fromNullishOr(params["token"]), isTokenShape)
    )

    const inviteNotFound = (locale: Locale) =>
      page(
        locale,
        messages[locale].inviteNotFound,
        [{ _tag: "Link", label: messages[locale].openRefood, href: "/" }],
        404
      )

    const alreadyInHousehold = (locale: Locale) =>
      page(
        locale,
        messages[locale].alreadyInHousehold,
        [{ _tag: "Link", label: messages[locale].openRefood, href: "/" }],
        409
      )

    /** The page for an invite, for a signed-in Member: confirm, or why it cannot be used. */
    const invitePage = Effect.fnUntraced(function* (member: SignedInMember, token: string) {
      const locale = member.locale
      const text = messages[locale]
      const preview = yield* invites.preview(hashToken(token))
      if (Option.isNone(preview)) {
        return inviteNotFound(locale)
      }
      const usable = checkOneTimeToken(preview.value.state, yield* DateTime.now)
      if (Result.isFailure(usable)) {
        return page(
          locale,
          text.inviteRefused[usable.failure],
          [{ _tag: "Link", label: text.openRefood, href: "/" }],
          410
        )
      }
      if (Option.isSome(member.householdId)) {
        return alreadyInHousehold(locale)
      }
      return page(locale, text.inviteConfirm(preview.value.household.name, preview.value.inviterName), [
        { _tag: "Post", label: text.join },
        { _tag: "Link", label: text.notNow, href: "/" }
      ])
    })

    const showInvite = HttpRouter.add(
      "GET",
      "/invite/:token",
      (request) =>
        Effect.gen(function* () {
          const token = yield* inviteToken
          if (Option.isNone(token)) {
            return inviteNotFound(browserLocale(request))
          }
          const member = yield* signedIn
          if (Option.isNone(member)) {
            return redirect(signInLocation(`/invite/${token.value}`))
          }
          return yield* invitePage(member.value, token.value)
        }),
      { redactedParams: ["token"] }
    )

    const acceptInvite = HttpRouter.add(
      "POST",
      "/invite/:token",
      (request) =>
        Effect.gen(function* () {
          const token = yield* inviteToken
          if (Option.isNone(token)) {
            return inviteNotFound(browserLocale(request))
          }
          const member = yield* signedIn
          if (Option.isNone(member)) {
            return redirect(signInLocation(`/invite/${token.value}`), 303)
          }
          const locale = member.value.locale
          return yield* invites.accept(hashToken(token.value), member.value.id).pipe(
            Effect.as(redirect("/", 303)),
            Effect.catchTags({
              InviteNotFound: () => Effect.succeed(inviteNotFound(locale)),
              InviteUnusable: (error) =>
                Effect.succeed(
                  page(
                    locale,
                    messages[locale].inviteRefused[error.reason],
                    [{ _tag: "Link", label: messages[locale].openRefood, href: "/" }],
                    410
                  )
                ),
              AlreadyInHousehold: () => Effect.succeed(alreadyInHousehold(locale))
            })
          )
        }),
      { redactedParams: ["token"] }
    )

    return Layer.mergeAll(signInPage, callback, showInvite, acceptInvite, LegalRoutes)
  })
)
