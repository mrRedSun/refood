import { ServiceName } from "@refood/domain"
import { Context, Duration, Effect, Layer, Logger, Option, References, Schema } from "effect"
import { faultWindow } from "./Verdict.ts"

// Every failure of an outside call is logged once with its `service` and `cause`
// (`outageAnnotations`). The api counts those that are refood's own from its log, so that no
// package needs to know of monitoring.

/** The log fields, annotated or passed with the message, of a failure that is refood's to fix. Any other log line does not decode. */
const OwnFault = Schema.Struct({
  service: ServiceName,
  cause: Schema.Literals(["Refused", "Internal", "quotaExhausted"])
})
const decodeOwnFault = Schema.decodeUnknownOption(OwnFault)

const isFields = (part: unknown): part is object => typeof part === "object" && part !== null

/** One log line's fields: its annotations, and those passed with the message. */
const fieldsOf = (annotations: object, message: unknown): object =>
  (Array.isArray(message) ? message : [message])
    .filter(isFields)
    .reduce((fields: object, part: object) => ({ ...fields, ...part }), annotations)

export class Faults extends Context.Service<
  Faults,
  {
    /** In how many minutes of `faultWindow` before `now` the service met a failure of refood's own. */
    readonly recent: (service: ServiceName, now: number) => number
  }
>()("@refood/api/Faults") {
  /** Counts what is logged by everything built with this layer. */
  static readonly layer = Layer.unwrap(
    Effect.sync(() => {
      // The minutes with a failure, as counts of minutes since the epoch.
      const seen = new Map<ServiceName, readonly number[]>()
      const minuteOf = (millis: number) => Math.floor(millis / 60_000)
      const within = (service: ServiceName, now: number) =>
        (seen.get(service) ?? []).filter((minute) => minuteOf(now) - minute < Duration.toMinutes(faultWindow))
      const counter = Logger.make(({ date, fiber, message }) => {
        const fault = decodeOwnFault(fieldsOf(fiber.getRef(References.CurrentLogAnnotations), message))
        if (Option.isSome(fault)) {
          const { service } = fault.value
          seen.set(service, [...new Set([...within(service, date.getTime()), minuteOf(date.getTime())])])
        }
      })
      return Layer.merge(
        Layer.succeed(Faults, { recent: (service, now) => within(service, now).length }),
        Logger.layer([counter], { mergeWithExisting: true })
      )
    })
  )
}
