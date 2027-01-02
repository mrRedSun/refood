// Calls that outlast a cut connection: a phone suspends the app and drops its requests, and the
// network comes and goes.
import { Context, Effect, Result } from "effect"
import { ApiUnavailable } from "./errors.ts"

/** How long to wait before each new try since the server was last heard. When they run out, the cut is an error. */
export const TryAgainAfter = Context.Reference<readonly number[]>("@refood/web/TryAgainAfter", {
  defaultValue: () => [500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]
})

/**
 * After this long out of sight, a request that still looks open may be dead without the browser
 * saying so. A call that is cheap to begin again is, then.
 */
export const staleAfter = 5000

/** Completes when the browser is online again, or the app is back in sight after at least `away` milliseconds. */
export const nextReturn = (away = 0): Effect.Effect<void> =>
  Effect.callback((resume) => {
    const hidden = () => (document.visibilityState === "hidden" ? Date.now() : undefined)
    let since = hidden()
    const back = () => {
      resume(Effect.void)
    }
    const seen = () => {
      const left = since
      since = hidden()
      if (since === undefined && left !== undefined && Date.now() - left >= away) back()
    }
    window.addEventListener("online", back)
    document.addEventListener("visibilitychange", seen)
    return Effect.sync(() => {
      window.removeEventListener("online", back)
      document.removeEventListener("visibilitychange", seen)
    })
  })

export const isCut = (error: unknown): boolean => error instanceof ApiUnavailable

/**
 * Makes a call again each time its connection is cut, after a wait that grows, and at once when the
 * app or the network is back. Only for a call that is safe to repeat. It fails as the call itself
 * did, when the call was refused or the server stayed out of reach. `heard` says that something new
 * arrived, which starts the waits over.
 */
export const lasting = <A, E, R>(
  call: (heard: () => void) => Effect.Effect<A, E, R>,
  { cut = isCut, stale = staleAfter }: { readonly cut?: (error: E) => boolean; readonly stale?: number } = {}
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const waits = yield* TryAgainAfter
    let tries = 0
    const heard = () => {
      tries = 0
    }
    for (;;) {
      const ended = yield* Effect.raceFirst(
        Effect.result(Effect.suspend(() => call(heard))),
        Effect.as(nextReturn(stale), "returned" as const)
      )
      if (ended === "returned") {
        heard()
        continue
      }
      const wait = waits[tries]
      if (Result.isSuccess(ended) || wait === undefined || !cut(ended.failure)) return yield* Effect.fromResult(ended)
      tries += 1
      yield* Effect.raceFirst(
        Effect.sleep(wait),
        Effect.tap(nextReturn(), () => Effect.sync(heard))
      )
    }
  })
