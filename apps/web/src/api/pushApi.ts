import type {
  ChatThreadId,
  PushAvailability,
  PushGroup,
  PushSubscriptionRefused,
  PushSubscriptionRequest,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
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
}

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
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
