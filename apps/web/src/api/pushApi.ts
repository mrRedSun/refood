import type {
  ChatThreadId,
  PushAvailability,
  PushGroup,
  PushSubscriptionRefused,
  PushSubscriptionRequest,
  SignInRequired,
  TimerEnd,
  TimerReport
} from "@refood/domain"
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, transportFailures, type ApiUnavailable } from "./errors.ts"

type Common = SignInRequired | ApiUnavailable

/** Notifications for this browser, and what it says so that none is sent needlessly. */
export interface PushApiShape {
  readonly pushAvailability: Effect.Effect<PushAvailability, Common>
  readonly subscribePush: (request: PushSubscriptionRequest) => Effect.Effect<void, PushSubscriptionRefused | Common>
  readonly unsubscribePush: Effect.Effect<void, Common>
  /** The Member saw the end of the answer in this chat. */
  readonly answerSeen: (threadId: ChatThreadId) => Effect.Effect<void, Common>
  /** What runs in one place of this browser, in place of what it said before. */
  readonly reportTimers: (report: TimerReport) => Effect.Effect<void, Common>
  /** This page is on screen and made the sound when the timer ended. */
  readonly timerRang: (end: TimerEnd) => Effect.Effect<void, Common>
}

/** A phone is often put away right after the tap, and the request has to outlive the page then. */
const outlivesPage = Effect.provideService(FetchHttpClient.RequestInit, { keepalive: true })

export const pushApi = (client: HttpApiClient.Client<typeof PushGroup>): PushApiShape => ({
  pushAvailability: client.push.availability().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  subscribePush: (request) =>
    client.push
      .subscribe({ payload: request })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  unsubscribePush: client.push
    .unsubscribe()
    .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  answerSeen: (threadId) =>
    client.push
      .answerSeen({ payload: { threadId } })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  reportTimers: (report) =>
    client.push
      .reportTimers({ payload: report })
      .pipe(outlivesPage, Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  timerRang: (end) =>
    client.push
      .timerRang({ payload: end })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
