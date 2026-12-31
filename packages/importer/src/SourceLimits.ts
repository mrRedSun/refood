/**
 * What keeps the photo finder within its sources' limits: a source that refused with 429 is left
 * alone until its time, by every process and across restarts (`PhotoSourcePauses`), and Wikimedia
 * gets a few requests of this process at once only.
 */

import { PhotoSourcePauses } from "@refood/domain"
import { Clock, Data, Duration, Effect, Ref, Semaphore } from "effect"

/** Wikimedia's policy allows this many requests at once. */
const wikimediaAtOnce = 3

/** The shortest pause after a 429, also when the source names no time. */
export const shortestPause = Duration.seconds(5)

/**
 * The hosts that share one limit. Every Wikimedia host counts together, since their limit is per
 * address; any other host has its own.
 */
export const limitGroupOf = (host: string): string =>
  host.endsWith(".wikimedia.org") || host.endsWith(".wikipedia.org") ? "wikimedia" : host

/** The wait a `Retry-After` header asks for, given in seconds or as a date; zero without one. */
export const retryAfterOf = (header: string | undefined, now: number): Duration.Duration => {
  const text = header?.trim() ?? ""
  const millis = /^\d+$/u.test(text) ? Number(text) * 1000 : Date.parse(text) - now
  return Number.isFinite(millis) ? Duration.millis(Math.max(0, millis)) : Duration.zero
}

/** A request that was not sent, because its source asked to be left alone for now. */
export class SourcePaused extends Data.TaggedError("SourcePaused") {}

export const makeSourceLimits = Effect.gen(function* () {
  const kept = yield* PhotoSourcePauses
  const wikimedia = yield* Semaphore.make(wikimediaAtOnce)
  /** When each group may be asked again, in epoch milliseconds. */
  const until = yield* Ref.make<ReadonlyMap<string, number>>(new Map())

  /** When each paused group may be asked again. */
  const pausedUntil = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const pauses = new Map(yield* kept.read)
    for (const [group, end] of yield* Ref.get(until)) {
      pauses.set(group, Math.max(end, pauses.get(group) ?? 0))
    }
    return new Map([...pauses].filter(([, end]) => end > now))
  })
  const pausedGroups = Effect.map(pausedUntil, (pauses) => new Set(pauses.keys()))

  /** How long until one of `hosts` may be asked; zero when one may be now. */
  const waitFor = Effect.fnUntraced(function* (hosts: readonly string[]) {
    const now = yield* Clock.currentTimeMillis
    const pauses = yield* pausedUntil
    const waits = hosts.map((host) => Math.max(0, (pauses.get(limitGroupOf(host)) ?? 0) - now))
    return waits.length === 0 ? Duration.zero : Duration.millis(Math.min(...waits))
  })

  /** The hosts of `hosts` that may be asked now. */
  const open = (hosts: ReadonlySet<string>) =>
    Effect.map(pausedGroups, (paused) => new Set([...hosts].filter((host) => !paused.has(limitGroupOf(host)))))

  /** Sends one request to `host`, unless it is paused by the time it may go out. */
  const send = <A, E, R>(host: string, request: Effect.Effect<A, E, R>): Effect.Effect<A, E | SourcePaused, R> => {
    const group = limitGroupOf(host)
    const unlessPaused = Effect.flatMap(pausedGroups, (paused): Effect.Effect<A, E | SourcePaused, R> =>
      paused.has(group) ? Effect.fail(new SourcePaused()) : request
    )
    return group === "wikimedia" ? wikimedia.withPermit(unlessPaused) : unlessPaused
  }

  /** Leaves `host` and those sharing its limit alone for as long as its `Retry-After` asks. */
  const pause = Effect.fnUntraced(function* (host: string, retryAfter: string | undefined) {
    const now = yield* Clock.currentTimeMillis
    const wait = Duration.max(shortestPause, retryAfterOf(retryAfter, now))
    const group = limitGroupOf(host)
    const end = now + Duration.toMillis(wait)
    yield* Ref.update(until, (pauses) => new Map(pauses).set(group, Math.max(end, pauses.get(group) ?? 0)))
    yield* kept.keep(group, end)
    yield* Effect.logWarning("A photo source asked to be left alone", {
      group,
      seconds: Math.ceil(Duration.toSeconds(wait))
    })
  })

  return { open, send, pause, waitFor }
})
