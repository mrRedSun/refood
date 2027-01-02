import { CookingTimerRepository, PushSubscriptionRepository } from "@refood/db"
import { CurrentMember, isPushServiceAddress, PushSubscriptionRefused, RefoodApi } from "@refood/domain"
import { Effect, Option } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { AnswersSeen } from "../push/AnswersSeen.ts"
import { PushSender } from "../push/PushSender.ts"
import { TimersRung } from "../push/TimersRung.ts"
import { hashToken } from "../Tokens.ts"
import { readCookie, sessionCookieName } from "./Cookies.ts"

/** The session the request came with, which the middleware has found to be a Member's. */
const sessionHash = Effect.map(readCookie(sessionCookieName), Option.map(hashToken))

const done = HttpServerResponse.empty({ status: 204 })

export const PushHandlers = HttpApiBuilder.group(
  RefoodApi,
  "push",
  Effect.fn(function* (handlers) {
    const push = yield* PushSender
    const seen = yield* AnswersSeen
    const rung = yield* TimersRung
    const subscriptions = yield* PushSubscriptionRepository
    const timers = yield* CookingTimerRepository

    const ofSession = (change: (hash: string) => Effect.Effect<void>) =>
      Effect.flatMap(sessionHash, (hash) => (Option.isSome(hash) ? change(hash.value) : Effect.void)).pipe(
        Effect.as(done)
      )

    return handlers
      .handle("availability", () => Effect.succeed(push.availability))
      .handle("subscribe", ({ payload }) =>
        push.availability._tag === "Off"
          ? Effect.fail(new PushSubscriptionRefused({ reason: "off" }))
          : isPushServiceAddress(payload.endpoint)
            ? ofSession((hash) => subscriptions.put(hash, payload))
            : Effect.fail(new PushSubscriptionRefused({ reason: "unknownService" }))
      )
      .handle("unsubscribe", () => ofSession(subscriptions.remove))
      .handle("answerSeen", ({ payload }) =>
        Effect.gen(function* () {
          const { id } = yield* CurrentMember
          yield* seen.confirm(id, payload.threadId)
          return done
        })
      )
      .handle("reportTimers", ({ payload }) =>
        push.availability._tag === "Off" ? Effect.succeed(done) : ofSession((hash) => timers.report(hash, payload))
      )
      .handle("timerRang", ({ payload }) =>
        Effect.flatMap(CurrentMember, ({ id }) => ofSession((hash) => rung.confirm(id, hash, payload)))
      )
  })
)
