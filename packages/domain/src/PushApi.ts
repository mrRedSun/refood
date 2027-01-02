import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { SessionAuth } from "./Api.ts"
import { TimerEnd, TimerReport } from "./CookingTimers.ts"
import { ChatThreadId } from "./Ids.ts"
import { Locale } from "./Locale.ts"
import { PushSubscription } from "./Push.ts"

/** Whether this server sends notifications, and the key a browser subscribes with. */
export const PushAvailability = Schema.TaggedUnion({
  Off: {},
  On: { publicKey: Schema.NonEmptyString }
})
export type PushAvailability = typeof PushAvailability.Type

/** This browser's subscription, and the language its notifications are in. */
export const PushSubscriptionRequest = Schema.Struct({ ...PushSubscription.fields, locale: Locale })
export type PushSubscriptionRequest = typeof PushSubscriptionRequest.Type

/** The address is not one of the push services the server sends to, or the server sends nothing. */
export class PushSubscriptionRefused extends Schema.TaggedError<PushSubscriptionRefused>()(
  "PushSubscriptionRefused",
  { reason: Schema.Literals(["unknownService", "off"]) },
  { httpApiStatus: 400 }
) {}

/**
 * Each endpoint acts on the signed-in Member, and the subscription is the one of the session the
 * request comes with, so no request can name another Member or another browser.
 */
export class PushGroup extends HttpApiGroup.make("push")
  .add(
    HttpApiEndpoint.get("availability", "/push", { success: PushAvailability }),
    HttpApiEndpoint.put("subscribe", "/push/subscription", {
      payload: PushSubscriptionRequest,
      success: HttpApiSchema.NoContent,
      error: PushSubscriptionRefused
    }),
    HttpApiEndpoint.delete("unsubscribe", "/push/subscription", { success: HttpApiSchema.NoContent }),
    /** The Member saw the end of the answer in this chat, so no notification has to say so. */
    HttpApiEndpoint.post("answerSeen", "/push/answer-seen", {
      payload: Schema.Struct({ threadId: ChatThreadId }),
      success: HttpApiSchema.NoContent
    }),
    /** The cooking timers running in this browser now, so that their ends are told of when it is away. */
    HttpApiEndpoint.put("reportTimers", "/push/timers", {
      payload: TimerReport,
      success: HttpApiSchema.NoContent
    }),
    /** A timer rang in this browser with refood in view, so this one needs no notification of it. */
    HttpApiEndpoint.post("timerRang", "/push/timer-rang", {
      payload: TimerEnd,
      success: HttpApiSchema.NoContent
    })
  )
  .middleware(SessionAuth)
  .prefix("/api") {}
