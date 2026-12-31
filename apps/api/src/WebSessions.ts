import type { Locale, SignedInMember } from "@refood/domain"
import { MemberRepository, SessionRepository, SignInAttemptRepository } from "@refood/db"
import { Context, Data, DateTime, Duration, Effect, Layer, Option, Result } from "effect"
import type { SecureRandom } from "effect/crypto"
import { authorizationUrl, type CallbackParams, type CallbackRefusal, checkCallback, returnPath } from "./oidc/Flow.ts"
import { type IdTokenRejected, OidcClient, type OidcUnavailable } from "./oidc/OidcClient.ts"
import { ApiSettings } from "./Settings.ts"
import { hashToken, isTokenShape, newToken } from "./Tokens.ts"

/** How long a browser has between leaving for the provider and coming back. */
export const signInLifetime = Duration.minutes(10)

/**
 * The callback does not complete a sign-in: this browser has none in progress (`NotStarted`, also
 * when it expired or was already completed), or the callback does not belong to it.
 */
export class SignInRefused extends Data.TaggedError("SignInRefused")<{
  readonly reason: "NotStarted" | CallbackRefusal
}> {}

export type SignInFailure = SignInRefused | OidcUnavailable | IdTokenRejected

/**
 * Web sign-in and sessions. Signing in is two steps around the provider: `start` keeps the
 * attempt server-side and gives the browser a random value that names it, and `finish` takes the
 * attempt back with that value, so a callback completes only in the browser that started it, and
 * once. Tokens leave this service only to be set as cookies.
 */
export class WebSessions extends Context.Service<
  WebSessions,
  {
    readonly start: (
      returnTo: Option.Option<string>
    ) => Effect.Effect<{ readonly location: string; readonly browserToken: string }, OidcUnavailable>
    readonly finish: (input: {
      readonly browserToken: Option.Option<string>
      readonly params: CallbackParams
      readonly fallbackLocale: Locale
    }) => Effect.Effect<{ readonly sessionToken: string; readonly returnTo: string }, SignInFailure>
    readonly current: (sessionToken: string) => Effect.Effect<Option.Option<SignedInMember>>
    readonly signOut: (sessionToken: string) => Effect.Effect<void>
  }
>()("@refood/api/WebSessions") {
  static readonly layer: Layer.Layer<
    WebSessions,
    never,
    | ApiSettings
    | OidcClient
    | MemberRepository
    | SessionRepository
    | SignInAttemptRepository
    | SecureRandom.SecureRandom
  > = Layer.effect(
    WebSessions,
    Effect.gen(function* () {
      const settings = yield* ApiSettings
      const oidc = yield* OidcClient
      const members = yield* MemberRepository
      const sessions = yield* SessionRepository
      const attempts = yield* SignInAttemptRepository
      const random = yield* Effect.context<SecureRandom.SecureRandom>()
      const token = Effect.provideContext(newToken, random)

      const start = Effect.fn("WebSessions.start")(function* (returnTo: Option.Option<string>) {
        const provider = yield* oidc.metadata
        const [browserToken, state, nonce, codeVerifier] = yield* Effect.all([token, token, token, token])
        const expiresAt = DateTime.addDuration(yield* DateTime.now, signInLifetime)
        yield* attempts.begin(hashToken(browserToken), {
          state,
          nonce,
          codeVerifier,
          returnTo: returnPath(returnTo),
          expiresAt
        })
        const location = authorizationUrl({
          authorizationEndpoint: provider.authorizationEndpoint,
          clientId: settings.oidc.clientId,
          redirectUrl: settings.oidc.redirectUrl,
          state,
          nonce,
          codeVerifier
        })
        return { location, browserToken }
      })

      const finish = Effect.fn("WebSessions.finish")(function* (input: {
        readonly browserToken: Option.Option<string>
        readonly params: CallbackParams
        readonly fallbackLocale: Locale
      }) {
        const browserToken = yield* Effect.fromOption(Option.filter(input.browserToken, isTokenShape)).pipe(
          Effect.mapError(() => new SignInRefused({ reason: "NotStarted" }))
        )
        const attempt = yield* attempts.take(hashToken(browserToken)).pipe(
          Effect.flatMap((found) => Effect.fromOption(found)),
          Effect.mapError(() => new SignInRefused({ reason: "NotStarted" }))
        )
        const provider = yield* oidc.metadata
        const code = yield* Effect.fromResult(
          checkCallback(input.params, {
            state: attempt.state,
            issuer: provider.issuer,
            issuerParameterRequired: provider.issuerParameterRequired
          }).pipe(Result.mapError((reason) => new SignInRefused({ reason })))
        )
        const identity = yield* oidc.exchange({ code, codeVerifier: attempt.codeVerifier, nonce: attempt.nonce })
        const member = yield* members.signIn({
          subject: identity.subject,
          displayName: identity.displayName,
          locale: Option.getOrElse(identity.locale, () => input.fallbackLocale)
        })
        const sessionToken = yield* token
        yield* sessions.create({
          tokenHash: hashToken(sessionToken),
          memberId: member.id,
          expiresAt: DateTime.addDuration(yield* DateTime.now, settings.sessionLifetime)
        })
        return { sessionToken, returnTo: attempt.returnTo }
      })

      const current = (sessionToken: string) =>
        isTokenShape(sessionToken) ? sessions.find(hashToken(sessionToken)) : Effect.succeedNone

      const signOut = (sessionToken: string) =>
        isTokenShape(sessionToken) ? sessions.remove(hashToken(sessionToken)) : Effect.void

      return WebSessions.of({ start, finish, current, signOut })
    })
  )
}
