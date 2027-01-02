import { RunningTurns } from "@refood/agent"
import { ChefEngineSettings } from "@refood/agent"
import {
  ChefModelRepository,
  HouseholdRepository,
  HouseholdScope,
  InviteRepository,
  McpAuthRepository,
  MemberRepository,
  TelegramLinkRepository,
  FoodCorrectionStore,
  FoodEstimateStore
} from "@refood/db"
import {
  ChefNotOnClaude,
  CurrentMember,
  type ChefModelChoice,
  FoodFiguresRefused,
  judgeCorrection,
  McpAccessNotFound,
  RefoodApi,
  SessionAuth,
  SignInRequired,
  type SignedInMember
} from "@refood/domain"
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { personalTokenPrefix } from "../mcp/Rules.ts"
import { ApiSettings } from "../Settings.ts"
import { hashToken, newToken } from "../Tokens.ts"
import { WebSessions } from "../WebSessions.ts"
import { AvatarHandlers } from "./AvatarHandlers.ts"
import { ChatHandlers } from "./ChatHandlers.ts"
import { householdScope } from "./HouseholdScope.ts"
import { ImportHandlers } from "./ImportHandlers.ts"
import { MediaHandlers } from "./MediaHandlers.ts"
import { PlanningHandlers } from "./PlanningHandlers.ts"
import { PushHandlers } from "./PushHandlers.ts"
import { RecipeHandlers } from "./RecipeHandlers.ts"
import { SilpoHandlers } from "./SilpoHandlers.ts"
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

export const SystemHandlers = HttpApiBuilder.group(
  RefoodApi,
  "system",
  Effect.fn(function* (handlers) {
    const turns = yield* RunningTurns
    return handlers.handle("health", () => Effect.map(turns.count, (runningTurns) => ({ status: "ok", runningTurns })))
  })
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
    const turns = yield* RunningTurns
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
      .handle("removeMember", ({ params }) =>
        Effect.gen(function* () {
          const member = yield* CurrentMember
          // Removed first, so they can start nothing new; a caller who hangs up leaves neither half undone.
          yield* inHousehold(households.removeMember(params.memberId)).pipe(
            Effect.andThen(turns.endAccess(params.memberId)),
            Effect.uninterruptible
          )
          // The caller's own session ended with the membership, so the browser forgets it too.
          const response = HttpServerResponse.empty({ status: 204 })
          return params.memberId === member.id ? response.pipe(clearCookie(sessionCookieName)) : response
        })
      )
  })
)

export const McpAccessHandlers = HttpApiBuilder.group(
  RefoodApi,
  "mcpAccess",
  Effect.fn(function* (handlers) {
    const repository = yield* McpAuthRepository
    const random = yield* Effect.context<SecureRandom.SecureRandom>()
    const found = (existed: boolean) => (existed ? Effect.void : Effect.fail(new McpAccessNotFound()))
    const asMember = <A, E, R>(use: (member: SignedInMember) => Effect.Effect<A, E, R>) =>
      Effect.flatMap(Effect.service(CurrentMember), use)

    return handlers
      .handle("listClients", () => asMember((member) => repository.listGrants(member.id)))
      .handle("revokeClient", ({ params }) =>
        asMember((member) => Effect.flatMap(repository.revokeMemberGrant(member.id, params.id), found))
      )
      .handle("listTokens", () => asMember((member) => repository.listPersonalTokens(member.id)))
      .handle("createToken", ({ payload }) =>
        asMember((member) =>
          Effect.gen(function* () {
            const secret = `${personalTokenPrefix}${yield* Effect.provideContext(newToken, random)}`
            const token = yield* repository.createPersonalToken({
              memberId: member.id,
              tokenHash: hashToken(secret),
              name: payload.name,
              scopes: [...new Set(payload.scopes)],
              expiresAt: DateTime.addDuration(yield* DateTime.now, Duration.days(payload.expiresInDays))
            })
            return { token, secret }
          })
        )
      )
      .handle("revokeToken", ({ params }) =>
        asMember((member) => Effect.flatMap(repository.revokePersonalToken(member.id, params.id), found))
      )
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

export const WhatsNewHandlers = HttpApiBuilder.group(
  RefoodApi,
  "whatsNew",
  Effect.fn(function* (handlers) {
    const members = yield* MemberRepository
    return handlers
      .handle("get", () => Effect.flatMap(Effect.service(CurrentMember), ({ id }) => members.whatsNew(id)))
      .handle("change", ({ payload }) =>
        Effect.gen(function* () {
          const { id } = yield* CurrentMember
          yield* members.changeWhatsNew(id, payload)
          return HttpServerResponse.empty({ status: 204 })
        })
      )
  })
)

/** The estimates of the foods the signed-in Member's Household cooks with, and its own corrections. */
export const FoodHandlers = HttpApiBuilder.group(
  RefoodApi,
  "foods",
  Effect.fn(function* (handlers) {
    const foods = yield* FoodEstimateStore
    const corrections = yield* FoodCorrectionStore
    const scope = Effect.flatMap(Effect.service(CurrentMember), householdScope)
    return handlers
      .handle("estimates", () => Effect.flatMap(scope, foods.visibleTo))
      .handle("corrections", () => Effect.flatMap(scope, ({ householdId }) => corrections.of(householdId)))
      .handle("correct", ({ payload }) =>
        Effect.gen(function* () {
          const { householdId, memberId } = yield* scope
          const verdict = judgeCorrection(payload.figures)
          yield* verdict._tag === "Refused"
            ? Effect.fail(new FoodFiguresRefused({ reason: verdict.reason }))
            : corrections.correct(householdId, memberId, { ...payload, figures: verdict.figures })
        })
      )
      .handle("reset", ({ payload }) =>
        Effect.flatMap(scope, ({ householdId }) => corrections.reset(householdId, payload.key))
      )
  })
)

/** The chef's model and effort, which only the Members of the first Household may read or change. */
export const ChefModelHandlers = HttpApiBuilder.group(
  RefoodApi,
  "chefModel",
  Effect.fn(function* (handlers) {
    const engine = yield* ChefEngineSettings
    const models = yield* ChefModelRepository

    /** Permission first, so that nobody else learns which engine the server runs. */
    const settings = models.chosen.pipe(
      Effect.flatMap((chosen) =>
        engine._tag === "Claude"
          ? Effect.succeed({
              server: { model: engine.model, effort: engine.effort },
              chosen: Option.getOrNull(chosen)
            })
          : Effect.fail(new ChefNotOnClaude())
      )
    )

    /** `settings` refuses before anything is written. */
    const write = (choice: Option.Option<ChefModelChoice>) =>
      settings.pipe(Effect.andThen(models.choose(choice)), Effect.andThen(settings))

    return handlers
      .handle("get", () => inHousehold(settings))
      .handle("choose", ({ payload }) => inHousehold(write(Option.some(payload))))
      .handle("reset", () => inHousehold(write(Option.none())))
  })
)

/** The `HttpApi` routes, with their handlers and the session middleware. */
export const ApiRoutes = HttpApiBuilder.layer(RefoodApi).pipe(
  Layer.provide([
    SystemHandlers,
    AuthHandlers,
    HouseholdHandlers,
    McpAccessHandlers,
    RecipeHandlers,
    PlanningHandlers,
    AvatarHandlers,
    MediaHandlers,
    TelegramHandlers,
    ChatHandlers,
    ImportHandlers,
    SilpoHandlers,
    WhatsNewHandlers,
    FoodHandlers,
    ChefModelHandlers,
    PushHandlers
  ]),
  Layer.provide(SessionAuthLive)
)
