import { HouseholdRepository, HouseholdScope, InviteRepository, TelegramLinkRepository } from "@refood/db"
import { CurrentMember, RefoodApi, SessionAuth, SignInRequired } from "@refood/domain"
import { DateTime, Effect, Layer, Option, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ApiSettings } from "../Settings.ts"
import { hashToken, newToken } from "../Tokens.ts"
import { WebSessions } from "../WebSessions.ts"
import { householdScope } from "./HouseholdScope.ts"
import { RecipeHandlers } from "./RecipeHandlers.ts"
import { clearCookie, readCookie, sessionCookieName } from "./Cookies.ts"

/** Resolves the session cookie to the signed-in Member. */
export const SessionAuthLive = Layer.effect(
  SessionAuth,
  Effect.gen(function* () {
    const sessions = yield* WebSessions
    return SessionAuth.of({
      session: (httpEffect, { credential }) =>
        Effect.gen(function* () {
          const member = yield* sessions.current(Redacted.value(credential)).pipe(
            Effect.flatMap((found) => Effect.fromOption(found)),
            Effect.mapError(() => new SignInRequired())
          )
          return yield* Effect.provideService(httpEffect, CurrentMember, member)
        })
    })
  })
)

export { householdScope } from "./HouseholdScope.ts"

const inHousehold = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const scope = yield* householdScope(yield* CurrentMember)
    return yield* Effect.provideService(effect, HouseholdScope, scope)
  })

export const SystemHandlers = HttpApiBuilder.group(RefoodApi, "system", (handlers) =>
  handlers.handle("health", () => Effect.succeed({ status: "ok" as const }))
)

export const AuthHandlers = HttpApiBuilder.group(
  RefoodApi,
  "auth",
  Effect.fn(function* (handlers) {
    const sessions = yield* WebSessions
    return handlers
      .handle("me", () => Effect.service(CurrentMember))
      .handle("signOut", () =>
        Effect.gen(function* () {
          const token = yield* readCookie(sessionCookieName)
          if (Option.isSome(token)) {
            yield* sessions.signOut(token.value)
          }
          return HttpServerResponse.empty({ status: 204 }).pipe(clearCookie(sessionCookieName))
        })
      )
  })
)

export const HouseholdHandlers = HttpApiBuilder.group(
  RefoodApi,
  "households",
  Effect.fn(function* (handlers) {
    const settings = yield* ApiSettings
    const households = yield* HouseholdRepository
    const invites = yield* InviteRepository
    const random = yield* Effect.context<SecureRandom.SecureRandom>()

    return handlers
      .handle("create", ({ payload }) =>
        Effect.flatMap(Effect.service(CurrentMember), (member) => households.create(member.id, payload.name))
      )
      .handle("current", () => inHousehold(households.current))
      .handle("createInvite", () =>
        inHousehold(
          Effect.gen(function* () {
            const token = yield* Effect.provideContext(newToken, random)
            const expiresAt = DateTime.addDuration(yield* DateTime.now, settings.inviteLifetime)
            const invite = yield* invites.create({ tokenHash: hashToken(token), expiresAt })
            return { invite, url: new URL(`/invite/${token}`, settings.origin).href }
          })
        )
      )
      .handle("listInvites", () => inHousehold(invites.list))
      .handle("revokeInvite", ({ params }) => inHousehold(invites.revoke(params.id)))
  })
)

export const TelegramHandlers = HttpApiBuilder.group(
  RefoodApi,
  "telegram",
  Effect.fn(function* (handlers) {
    const links = yield* TelegramLinkRepository
    return handlers
      .handle("list", () => Effect.flatMap(Effect.service(CurrentMember), (member) => links.list(member.id)))
      .handle("unlink", ({ params }) =>
        Effect.flatMap(Effect.service(CurrentMember), (member) => links.unlink(member.id, params.userId))
      )
  })
)

/** The `HttpApi` routes, with their handlers and the session middleware. */
export const ApiRoutes = HttpApiBuilder.layer(RefoodApi).pipe(
  Layer.provide([SystemHandlers, AuthHandlers, HouseholdHandlers, RecipeHandlers, TelegramHandlers]),
  Layer.provide(SessionAuthLive)
)
