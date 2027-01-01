import { InviteRepository, TelegramLinkRepository } from "@refood/db"
import {
  checkOneTimeToken,
  type Locale,
  outageAnnotations,
  outageText,
  type SignedInMember,
  type TelegramAccount
} from "@refood/domain"
import { DateTime, Effect, Layer, Option, Result } from "effect"
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { localeFromAcceptLanguage, returnPath } from "../oidc/Flow.ts"
import { ApiSettings } from "../Settings.ts"
import { hashToken, isTokenShape } from "../Tokens.ts"
import type { OidcUnavailable } from "../oidc/OidcClient.ts"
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

/** How the confirm page names a Telegram account: the username, which is unique, and the display name. */
const accountName = (account: TelegramAccount) =>
  Option.match(account.username, {
    onNone: () => `“${account.displayName}” (id ${account.userId.toString()})`,
    onSome: (username) => `@${username} (${account.displayName})`
  })

/**
 * The pages and redirects that a browser navigates to, rendered by the api itself: signing in
 * through the provider, and the invite and Telegram link confirm pages. They work without
 * JavaScript.
 */
const unavailablePage = (locale: Locale, error: OidcUnavailable) => ({
  title: messages[locale].signInUnavailableTitle,
  body: outageText("signIn", error.failure, locale)
})

export const PageRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* ApiSettings
    const sessions = yield* WebSessions
    const invites = yield* InviteRepository
    const telegram = yield* TelegramLinkRepository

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
            Effect.annotateLogs({ step: error.step, ...outageAnnotations("signIn", error.failure, error.status) }),
            Effect.as(page(browserLocale(request), unavailablePage(browserLocale(request), error), [], 503))
          )
        ),
        // `returnTo` can hold an invite or link token, so this request stays out of the request log.
        HttpMiddleware.withLoggerDisabled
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
            ...(failure._tag === "OidcUnavailable"
              ? { step: failure.step, ...outageAnnotations("signIn", failure.failure, failure.status) }
              : {})
          })
        )
        const text =
          failure._tag === "OidcUnavailable" ? unavailablePage(locale, failure) : messages[locale].signInFailed
        // No way back is offered where trying again cannot help.
        const hopeless = failure._tag === "OidcUnavailable" && failure.failure._tag === "Refused"
        return page(
          locale,
          text,
          hopeless ? [] : [{ _tag: "Link", label: messages[locale].tryAgain, href: "/auth/sign-in" }],
          400
        ).pipe(clearCookie(signInCookieName))
      })
    )

    /** The invite or link token from the path, if it has the shape of one; anything else is not looked up. */
    const pathToken = Effect.map(HttpRouter.params, (params) =>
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
          const token = yield* pathToken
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
          const token = yield* pathToken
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

    const linkNotFound = (locale: Locale) => page(locale, messages[locale].telegramNotFound, [], 404)

    /** Confirm, or why the link cannot be used. The Telegram account comes from the token alone. */
    const linkPage = Effect.fnUntraced(function* (member: SignedInMember, token: string) {
      const locale = member.locale
      const text = messages[locale]
      const preview = yield* telegram.preview(token)
      if (Option.isNone(preview)) {
        return linkNotFound(locale)
      }
      const usable = checkOneTimeToken(preview.value.state, yield* DateTime.now)
      if (Result.isFailure(usable)) {
        return page(locale, text.telegramRefused[usable.failure], [], 410)
      }
      return page(locale, text.telegramConfirm(accountName(preview.value.account)), [
        { _tag: "Post", label: text.telegramLink },
        { _tag: "Link", label: text.notNow, href: "/" }
      ])
    })

    const showLink = HttpRouter.add(
      "GET",
      "/telegram/link/:token",
      (request) =>
        Effect.gen(function* () {
          const token = yield* pathToken
          if (Option.isNone(token)) {
            return linkNotFound(browserLocale(request))
          }
          const member = yield* signedIn
          if (Option.isNone(member)) {
            return redirect(signInLocation(`/telegram/link/${token.value}`))
          }
          return yield* linkPage(member.value, token.value)
        }),
      { redactedParams: ["token"] }
    )

    const confirmLink = HttpRouter.add(
      "POST",
      "/telegram/link/:token",
      (request) =>
        Effect.gen(function* () {
          const token = yield* pathToken
          if (Option.isNone(token)) {
            return linkNotFound(browserLocale(request))
          }
          const member = yield* signedIn
          if (Option.isNone(member)) {
            return redirect(signInLocation(`/telegram/link/${token.value}`), 303)
          }
          const locale = member.value.locale
          const text = messages[locale]
          return yield* telegram.confirm(token.value, member.value.id).pipe(
            Effect.map((account) =>
              page(locale, text.telegramLinked(accountName(account)), [
                { _tag: "Link", label: text.openRefood, href: "/" }
              ])
            ),
            Effect.catchTags({
              TelegramLinkNotFound: () => Effect.succeed(linkNotFound(locale)),
              TelegramLinkUnusable: (error) =>
                Effect.succeed(page(locale, text.telegramRefused[error.reason], [], 410)),
              TelegramAlreadyLinked: () => Effect.succeed(page(locale, text.telegramAlreadyLinked, [], 409))
            })
          )
        }),
      { redactedParams: ["token"] }
    )

    return Layer.mergeAll(signInPage, callback, showInvite, acceptInvite, showLink, confirmLink, LegalRoutes)
  })
)
