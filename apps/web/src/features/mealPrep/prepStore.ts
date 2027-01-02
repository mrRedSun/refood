// The MealPrep cooked on this device, above the screens. The server owns how far it is, so that
// another device goes on at the same place: what happens here is shown at once and sent in order, one
// request at a time, and read again every few seconds for what happened elsewhere.
import { type MealPrepId, type MealPrepRevisionId, type MemberId, type PrepEvent, Servings } from "@refood/domain"
import type { TimerState } from "@refood/ui"
import { type Effect, Option } from "effect"
import { outcomeOf, type UnexpectedFailure } from "../../api/remote.ts"
import type { Run } from "../../api/Run.tsx"
import type { MealPrepApiShape } from "../../api/mealPrepApi.ts"
import { withApi } from "../../api/WebApi.ts"
import { startSession, sessionReducer, type Session, type SessionEvent } from "../cooking/model/session.ts"
import { encodeDevice, restoreDevice, type OnDevice } from "./model/device.ts"
import { begun, followReducer, shown, type FollowEvent, type Following } from "./model/following.ts"
import type { Placed } from "./model/storing.ts"
import { timerOf } from "./model/clocks.ts"

export type PrepError = Effect.Error<ReturnType<MealPrepApiShape["mealPrep"]>> | UnexpectedFailure

export interface PrepState {
  readonly following: Following<PrepError>
  /** The timers inside a step, which ring on this device only. */
  readonly timers: Session["timers"]
  /** What was put away so far. */
  readonly placed: readonly Placed[]
  /** Counts the times the server refused what was done here, because it was changed elsewhere. */
  readonly refusals: number
}

export interface PrepStore {
  readonly current: () => PrepState
  readonly subscribe: (changed: () => void) => () => void
  readonly open: (id: MealPrepId) => void
  readonly did: (...events: readonly PrepEvent[]) => void
  readonly timer: (id: string, step: number, state: TimerState) => void
  readonly dismiss: (id: string) => void
  /** Notes the timers inside steps that ran out, and answers whether there were any. */
  readonly tick: () => boolean
  readonly place: (change: (placed: readonly Placed[]) => readonly Placed[]) => void
  readonly refresh: () => void
  /** The cook looks at something else. What was begun stays in the pill. */
  readonly rest: () => void
  readonly leave: () => void
  /** Sends and reads while the app is open. Returns the way to stop. */
  readonly start: () => () => void
}

const pollMs = 20_000
const retryMs = 5_000

const none: Session["timers"] = {}

export const createPrepStore = (member: MemberId, now: () => number, run: Run): PrepStore => {
  const key = `refood.mealPrep.${member}`
  const read = (): Option.Option<OnDevice> => {
    try {
      return Option.flatMap(Option.fromNullOr(window.localStorage.getItem(key)), (text) => restoreDevice(text, now()))
    } catch {
      // A browser that refuses storage: the server still knows how far the MealPrep is.
      return Option.none()
    }
  }
  const write = (text: string | undefined): void => {
    try {
      if (text === undefined) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, text)
    } catch {
      // Refused: see above.
    }
  }

  const kept = read()
  /** What the device kept, until the MealPrep it belongs to has been read. */
  let waiting = kept
  let state: PrepState = {
    following: Option.match(kept, { onNone: () => ({ _tag: "None" }), onSome: ({ id }) => ({ _tag: "Opening", id }) }),
    timers: none,
    placed: [],
    refusals: 0
  }
  const listeners = new Set<() => void>()

  const persist = () => {
    const { following, timers, placed } = state
    switch (following._tag) {
      case "Cooking": {
        const view = shown(following)
        const ends = view.mealPrep.progress.timers.flatMap((clock) => {
          const timer = timerOf(clock)
          return timer._tag === "Running" ? [timer.endsAt] : []
        })
        write(
          encodeDevice({
            id: following.id,
            revisionId: following.told.mealPrep.revisionId,
            timers,
            placed,
            touchedAt: Math.max(now(), ...ends)
          })
        )
        return
      }
      case "None":
        write(undefined)
        return
      case "Opening":
      case "Failed":
        return
    }
  }
  const replace = (next: PrepState) => {
    state = next
    for (const listener of listeners) listener()
  }
  /** `touched`: the cook did something here, which is what keeps it alive on the device. */
  const follow = (event: FollowEvent<PrepError>, touched: boolean) => {
    const before = state
    const following = followReducer(before.following, event)
    if (following === before.following) return
    const revisionOf = (of: Following<PrepError>): MealPrepRevisionId | undefined =>
      of._tag === "Cooking" ? of.told.mealPrep.revisionId : undefined
    const revision = revisionOf(following)
    const mine = (): Pick<PrepState, "timers" | "placed"> => {
      if (revision !== undefined && revision === revisionOf(before.following)) return before
      const own = Option.filter(waiting, (device) => device.revisionId === revision)
      return Option.getOrElse(own, () => ({ timers: none, placed: [] }))
    }
    const { timers, placed } = mine()
    // One begun on another device is from now on cooked on this one too.
    const taken =
      following._tag === "Cooking" &&
      before.following._tag !== "Cooking" &&
      Option.isNone(waiting) &&
      begun(shown(following))
    if (following._tag === "Cooking" || following._tag === "None") waiting = Option.none()
    replace({ ...before, following, timers, placed })
    if (touched || taken || following._tag === "None") persist()
  }
  const session = (event: SessionEvent) => {
    // Only the timers of a CookingSession are borrowed; the step is the server's.
    const before: Session = { ...startSession(0, Servings.make(1)), timers: state.timers }
    const { timers } = sessionReducer(before, event)
    if (timers === before.timers) return
    replace({ ...state, timers })
    persist()
  }

  let stop = new AbortController()
  let busy = false
  let wanted = false
  let retry: number | undefined

  /** Sends what is pending, oldest first, then reads if asked to. Answers whether to go on. */
  const once = async (signal: AbortSignal): Promise<boolean> => {
    const { following } = state
    if (following._tag === "None") return false
    const [first] = following._tag === "Cooking" ? following.pending : []
    if (following._tag === "Cooking" && first !== undefined) {
      const { revisionId } = following.told.mealPrep
      const outcome = outcomeOf(
        await run(
          withApi((api) => api.addPrepEvent(following.id, revisionId, first.event)),
          { signal }
        )
      )
      if (signal.aborted || outcome._tag === "Interrupted") return false
      if (outcome._tag === "Ok") {
        follow({ _tag: "Saved", progress: outcome.value, now: now() }, false)
        return true
      }
      switch (outcome.error._tag) {
        case "RevisionConflict":
        case "MealPrepArchived":
        case "MealPrepPartNotFound":
        case "MealPrepNotFound":
          follow({ _tag: "Refused" }, false)
          replace({ ...state, refusals: state.refusals + 1 })
          wanted = true
          return true
        case "ApiUnavailable":
        case "SignInRequired":
        case "HouseholdRequired":
        case "UnexpectedFailure":
          follow({ _tag: "NotSaved" }, false)
          window.clearTimeout(retry)
          retry = window.setTimeout(pump, retryMs)
          return false
      }
    }
    if (!wanted) return false
    wanted = false
    const { id } = following
    const outcome = outcomeOf(
      await run(
        withApi((api) => api.mealPrep(id)),
        { signal }
      )
    )
    if (signal.aborted || outcome._tag === "Interrupted") return false
    if (outcome._tag === "Ok") follow({ _tag: "Told", view: outcome.value }, false)
    else if (outcome.error._tag === "MealPrepNotFound" && state.following._tag === "Cooking") {
      follow({ _tag: "Left" }, false)
    } else follow({ _tag: "NotTold", error: outcome.error }, false)
    return true
  }
  const pump = () => {
    if (busy) return
    busy = true
    const { signal } = stop
    const go = async (): Promise<void> => ((await once(signal)) ? go() : undefined)
    void go().finally(() => {
      if (signal === stop.signal) busy = false
    })
  }
  const refresh = () => {
    wanted = true
    pump()
  }

  return {
    current: () => state,
    subscribe: (changed) => {
      listeners.add(changed)
      return () => {
        listeners.delete(changed)
      }
    },
    open: (id) => {
      follow({ _tag: "Opened", id }, false)
      refresh()
    },
    did: (...events) => {
      for (const event of events) follow({ _tag: "Did", event, now: now() }, true)
      pump()
    },
    timer: (id, step, timer) => {
      session({ _tag: "TimerChanged", id, step, state: timer })
    },
    dismiss: (id) => {
      session({ _tag: "Dismissed", id })
    },
    tick: () => {
      const before = state.timers
      session({ _tag: "Ticked", now: now() })
      return state.timers !== before
    },
    place: (change) => {
      replace({ ...state, placed: change(state.placed) })
      persist()
    },
    refresh,
    rest: () => {
      const { following, placed, timers } = state
      const idle =
        following._tag !== "Cooking" ||
        (!begun(shown(following)) && placed.length === 0 && Object.keys(timers).length === 0)
      if (idle) follow({ _tag: "Left" }, true)
    },
    leave: () => {
      follow({ _tag: "Left" }, true)
    },
    start: () => {
      stop = new AbortController()
      busy = false
      const look = () => {
        if (document.visibilityState === "visible" && state.following._tag !== "None") refresh()
      }
      look()
      document.addEventListener("visibilitychange", look)
      window.addEventListener("online", look)
      const interval = window.setInterval(look, pollMs)
      return () => {
        stop.abort()
        window.clearTimeout(retry)
        document.removeEventListener("visibilitychange", look)
        window.removeEventListener("online", look)
        window.clearInterval(interval)
      }
    }
  }
}
