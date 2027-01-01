import type { ServiceCause } from "@refood/domain"
import { Duration } from "effect"

// What monitoring is told of one service. Only refood's own side turns it bad.

/** `down` is their outage, which monitoring reports but does not alarm on. */
export type ServiceState = "ok" | "down" | "fault"

/** How long a probe's answer stands, which is also the most often a service is asked. */
export const probeEvery = Duration.minutes(5)

/** Refusals of refood in a row before a probe counts: one may pass by itself. */
export const refusalsForFault = 2

/**
 * Failures of refood's own in real use turn a service bad once they fall in this many different
 * minutes of `faultWindow`. One action of a Member can log several at once, which counts as one.
 */
export const faultMinutes = 3
export const faultWindow = Duration.minutes(15)

/** What the probes of one service have found so far. */
export interface Probed {
  /** The last probe's failure; none when it was answered. */
  readonly failure: ServiceCause | undefined
  /** Probes in a row that failed on refood's side. */
  readonly refusals: number
}

export const unprobed: Probed = { failure: undefined, refusals: 0 }

/** Whether a failure is refood's to fix. */
export const isRefoods = (cause: ServiceCause): boolean => {
  switch (cause._tag) {
    case "Refused":
    case "Internal":
      return true
    case "Silent":
    case "Broken":
    case "Unclear":
    case "Busy":
    case "Blocked":
    case "NeedsMember":
      return false
  }
}

export const afterProbe = (before: Probed, failure: ServiceCause | undefined): Probed => ({
  failure,
  refusals: failure !== undefined && isRefoods(failure) ? before.refusals + 1 : 0
})

/** `faults` is in how many minutes of `faultWindow` real use met a failure of refood's own. */
export const stateOf = (probed: Probed, faults: number): ServiceState => {
  if (faults >= faultMinutes || probed.refusals >= refusalsForFault) {
    return "fault"
  }
  return probed.failure === undefined || isRefoods(probed.failure) ? "ok" : "down"
}
