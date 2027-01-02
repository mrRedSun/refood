// Tells the server when this browser's timers end, so that it can announce them with the app closed,
// and which ends this page rang for itself.
import { timerEndKey, timerNoticeLimit, TimerReport } from "@refood/domain"
import { DateTime, Duration } from "effect"
import { outcomeOf } from "../../api/remote.ts"
import type { Run } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { ringingAt, toBrowserTimer, worthSaying, type HeldTimer } from "./model/places.ts"
import type { ReportMemory } from "./remembered.ts"
import type { TimerStore } from "./store.ts"

const retryMs = 10_000
/** Later than this after an end, the server has told the other devices, and this one too. */
const inTimeMs = 3_000
/** The longest a browser's own timer is trusted to sleep. */
const longestNapMs = 60 * 60 * 1000

interface Unsaid {
  readonly source: string
  readonly timers: readonly HeldTimer[]
  /** Everything the place held, in one text, to tell whether it changed since. */
  readonly state: string
}

/** Reports while the app is open. Returns the way to stop. */
export const startReporter = ({
  store,
  memory,
  run,
  now = Date.now
}: {
  readonly store: TimerStore
  readonly memory: ReportMemory
  readonly run: Run
  readonly now?: () => number
}): (() => void) => {
  const stop = new AbortController()
  const { signal } = stop
  const said = new Map<string, string>()
  const rung = new Set<string>()
  let sending = false
  let retry: number | undefined
  let alarm: number | undefined

  /** The next place that changed since the server heard of it. */
  const unsaid = (): Unsaid | undefined => {
    const time = now()
    for (const [source, place] of store.places()) {
      if (place._tag === "Shared") continue
      const state = JSON.stringify(place.timers)
      if (said.get(source) === state) continue
      const timers = worthSaying(place.timers, time)
      if (timers.length > 0 || memory.holds(source, time - Duration.toMillis(timerNoticeLimit))) {
        return { source, timers, state }
      }
      said.set(source, state)
    }
    return undefined
  }

  /** Answers whether to go on with the next one. */
  const send = async ({ source, state, timers }: Unsaid): Promise<boolean> => {
    const until = timers.at(-1)?.endsAt
    // Noted first: an answer that is lost on its way back leaves the server holding them.
    if (until !== undefined) memory.hold(source, until)
    const sentAt = now()
    const report = TimerReport.make({
      source,
      revision: memory.nextRevision(sentAt),
      sentAt: DateTime.makeUnsafe(sentAt),
      timers: timers.map(toBrowserTimer)
    })
    const outcome = outcomeOf(
      await run(
        withApi((api) => api.reportTimers(report)),
        { signal }
      )
    )
    if (signal.aborted || outcome._tag === "Interrupted") return false
    if (outcome._tag === "Ok") {
      said.set(source, state)
      memory.hold(source, until)
      return true
    }
    switch (outcome.error._tag) {
      case "ApiUnavailable":
      case "UnexpectedFailure":
        window.clearTimeout(retry)
        retry = window.setTimeout(pump, retryMs)
        return false
      case "SignInRequired":
        // Nobody is told after the session, so there is nothing left to say in it.
        stop.abort()
        return false
    }
  }

  // One at a time, and each with what is true when it leaves, so the last one sent is the last word.
  const pump = () => {
    if (sending || signal.aborted) return
    const next = unsaid()
    if (next === undefined) return
    sending = true
    void send(next)
      .finally(() => {
        sending = false
      })
      .then((goOn) => {
        if (goOn) pump()
      })
  }

  const ring = () => {
    window.clearTimeout(alarm)
    if (signal.aborted) return
    const time = now()
    const ends = ringingAt(store.places())
    for (const { at, end } of ends) {
      const key = timerEndKey(end)
      if (at > time || rung.has(key)) continue
      rung.add(key)
      // Not told, the server sends this device a notification too many, and nothing worse.
      if (time - at < inTimeMs && document.visibilityState === "visible") {
        void run(withApi((api) => api.timerRang(end)))
      }
    }
    const coming = ends.filter(({ at }) => at > time).map(({ at }) => at - time)
    if (coming.length > 0) alarm = window.setTimeout(ring, Math.min(longestNapMs, ...coming))
  }

  const look = () => {
    ring()
    pump()
  }
  const unsubscribe = store.subscribe(look)
  window.addEventListener("online", look)
  // A hidden page slows or stops its timers, so look again the moment it is shown or left.
  document.addEventListener("visibilitychange", look)
  look()
  return () => {
    stop.abort()
    unsubscribe()
    window.clearTimeout(retry)
    window.clearTimeout(alarm)
    window.removeEventListener("online", look)
    document.removeEventListener("visibilitychange", look)
  }
}
