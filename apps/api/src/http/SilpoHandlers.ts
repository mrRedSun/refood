import { CurrentMember, RefoodApi, SignInRequired } from "@refood/domain"
import { Effect, Option } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { SilpoAccounts } from "../SilpoAccounts.ts"
import { readCookie, sessionCookieName } from "./Cookies.ts"
import { householdScope } from "./HouseholdScope.ts"

/** The signed-in Member's Silpo connection. */
export const SilpoHandlers = HttpApiBuilder.group(
  RefoodApi,
  "silpo",
  Effect.fn(function* (handlers) {
    const accounts = yield* SilpoAccounts
    const actor = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    return handlers
      .handle("status", () => Effect.flatMap(actor, accounts.status))
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          const caller = yield* actor
          // The session middleware has just read this cookie.
          const sessionToken = yield* Effect.fromOption(
            yield* readCookie(sessionCookieName),
            () => new SignInRequired()
          )
          const authorizationUrl = yield* accounts.connect(
            caller,
            sessionToken,
            Option.fromUndefinedOr(payload.returnTo)
          )
          return { authorizationUrl }
        })
      )
      .handle("setShared", ({ payload }) =>
        Effect.gen(function* () {
          const caller = yield* actor
          yield* accounts.setShared(caller, payload.shared)
          return yield* accounts.status(caller)
        })
      )
      .handle("disconnect", () =>
        Effect.gen(function* () {
          yield* accounts.disconnect(yield* actor)
          return HttpServerResponse.empty({ status: 204 })
        })
      )
  })
)
