import { PushSubscriptionRepository, type SubscribedBrowser } from "@refood/db"
import { isPushServiceAddress, type Locale, type MemberId, PushAvailability, type PushNotice } from "@refood/domain"
import { Cause, Clock, Context, Duration, Effect, Layer, Option } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { ApiSettings } from "../Settings.ts"
import { authorization, encrypt, serverKeys } from "./Encryption.ts"

/** Something to tell one Member, wherever they turned notifications on. */
export interface PushMessage {
  readonly notice: (locale: Locale) => PushNotice
  /** How long a push service holds it for a device that is out of reach. After that nobody is told. */
  readonly keepFor: Duration.Duration
  /** Sessions whose browser knows it already, by their token's hash. */
  readonly except?: readonly string[]
}

/** How one browser's push ended. Only these words are logged, never an address. */
type Delivery = "delivered" | "gone" | "unreachable" | "unusable" | `status-${string}`

const pushTimeout = Duration.seconds(10)

/**
 * Tells a Member something on every device where they turned notifications on. It is not about any
 * one occasion: the caller decides when, what and for how long it is worth telling.
 */
export class PushSender extends Context.Service<
  PushSender,
  {
    readonly availability: PushAvailability
    /**
     * Sends to each of the Member's browsers once, and returns when all have been tried. A push that
     * fails is logged and not sent again, so that none comes twice. It never fails its caller.
     */
    readonly send: (memberId: MemberId, message: PushMessage) => Effect.Effect<void>
  }
>()("@refood/api/PushSender") {
  /** Off without `REFOOD_PUSH_PRIVATE_KEY`. Needs the `HttpClient` toward the push services. */
  static readonly layer = Layer.effect(
    PushSender,
    Effect.gen(function* () {
      const settings = yield* ApiSettings
      if (Option.isNone(settings.pushPrivateKey)) {
        return PushSender.of({ availability: PushAvailability.cases.Off.make({}), send: () => Effect.void })
      }
      const keys = yield* serverKeys(settings.pushPrivateKey.value)
      const subscriptions = yield* PushSubscriptionRepository
      const http = HttpClient.withScope(yield* HttpClient.HttpClient)

      const post = Effect.fnUntraced(function* (browser: SubscribedBrowser, text: string, keepFor: Duration.Duration) {
        const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
        const signed = yield* Effect.promise(() =>
          authorization(keys, { endpoint: browser.endpoint, contact: settings.origin, nowSeconds })
        )
        const body = yield* Effect.try({ try: () => encrypt(browser, text), catch: () => "unusable" as const })
        const response = yield* http
          .execute(
            HttpClientRequest.post(browser.endpoint).pipe(
              HttpClientRequest.setHeaders({
                authorization: signed,
                "content-encoding": "aes128gcm",
                ttl: String(Math.floor(Duration.toSeconds(keepFor))),
                // A phone that dozes is woken for it: the Member is waiting for what it says.
                urgency: "high"
              }),
              HttpClientRequest.bodyUint8Array(body, "application/octet-stream")
            )
          )
          .pipe(Effect.mapError(() => "unreachable" as const))
        return response.status
      })

      const deliver = (browser: SubscribedBrowser, message: PushMessage): Effect.Effect<Delivery> =>
        // Checked when it was kept, and again here, the one place a push leaves from.
        !isPushServiceAddress(browser.endpoint)
          ? Effect.succeed("unusable")
          : post(browser, JSON.stringify(message.notice(browser.locale)), message.keepFor).pipe(
              Effect.scoped,
              Effect.timeoutOrElse({ duration: pushTimeout, orElse: () => Effect.fail("unreachable" as const) }),
              // No span and no redirect: the address is a secret of the browser's, and is the only one allowed.
              Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
              Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
              Effect.map((status): Delivery =>
                status >= 200 && status < 300
                  ? "delivered"
                  : status === 404 || status === 410
                    ? "gone"
                    : `status-${String(status)}`
              ),
              Effect.catch((reason) => Effect.succeed(reason)),
              Effect.tap((delivery) =>
                delivery === "gone" ? subscriptions.removeEndpoint(browser.endpoint) : Effect.void
              )
            )

      const send = Effect.fn("PushSender.send")(
        function* (memberId: MemberId, message: PushMessage) {
          const browsers = yield* subscriptions.of(memberId, message.except)
          const deliveries = yield* Effect.forEach(browsers, (browser) => deliver(browser, message), { concurrency: 4 })
          const failures = deliveries.filter((delivery) => delivery !== "delivered" && delivery !== "gone")
          if (failures.length > 0) {
            yield* Effect.logWarning("Some notifications were not taken").pipe(
              Effect.annotateLogs({ browsers: browsers.length, failures: failures.join(", ") })
            )
          }
        },
        Effect.catchCause((cause) =>
          Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.logWarning("Sending notifications failed")
        )
      )

      return PushSender.of({
        availability: PushAvailability.cases.On.make({ publicKey: keys.publicKey }),
        send
      })
    })
  )
}
