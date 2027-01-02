/**
 * A step timer as pure data. A running timer stores when it ends, not how much is left, so it stays
 * right after the page sleeps behind a locked screen.
 */
export type TimerState =
  | { readonly _tag: "Idle"; readonly durationMs: number }
  | { readonly _tag: "Running"; readonly durationMs: number; readonly endsAt: number }
  | { readonly _tag: "Paused"; readonly durationMs: number; readonly remainingMs: number }

export const idle = (durationMs: number): TimerState => ({ _tag: "Idle", durationMs })

/** Milliseconds left at `now`, never below zero. */
export const remainingMs = (state: TimerState, now: number): number => {
  switch (state._tag) {
    case "Idle":
      return state.durationMs
    case "Running":
      return Math.max(0, state.endsAt - now)
    case "Paused":
      return state.remainingMs
  }
}

export const isDone = (state: TimerState, now: number): boolean =>
  state._tag === "Running" && remainingMs(state, now) === 0

export const start = (state: TimerState, now: number): TimerState => {
  switch (state._tag) {
    case "Idle":
      return { _tag: "Running", durationMs: state.durationMs, endsAt: now + state.durationMs }
    case "Paused":
      return { _tag: "Running", durationMs: state.durationMs, endsAt: now + state.remainingMs }
    case "Running":
      return state
  }
}

export const pause = (state: TimerState, now: number): TimerState =>
  state._tag === "Running"
    ? { _tag: "Paused", durationMs: state.durationMs, remainingMs: remainingMs(state, now) }
    : state

export const reset = (state: TimerState): TimerState => idle(state.durationMs)

/** How a timer looks: waiting at its full length, counting, held, or run out. */
export type TimerFace = "standing" | "running" | "paused" | "ended"

export const timerFace = (state: TimerState, leftMs: number): TimerFace => {
  switch (state._tag) {
    case "Idle":
      return "standing"
    case "Running":
      return leftMs === 0 ? "ended" : "running"
    case "Paused":
      return "paused"
  }
}

/** The timer with `minutes` more, or fewer, and at most `longestMs` left. Only a running one goes on counting. */
export const extend = (state: TimerState, minutes: number, now: number, longestMs: number): TimerState => {
  const left = Math.min(longestMs, Math.max(0, remainingMs(state, now) + minutes * 60_000))
  const durationMs = Math.max(state.durationMs, left)
  return state._tag === "Running"
    ? { _tag: "Running", durationMs, endsAt: now + left }
    : { _tag: "Paused", durationMs, remainingMs: left }
}

/** `m:ss`, or `h:mm:ss` from an hour up, rounding partial seconds up so 0:00 means done. */
export const formatClock = (ms: number): string => {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const ss = String(seconds).padStart(2, "0")
  return hours > 0 ? `${String(hours)}:${String(minutes).padStart(2, "0")}:${ss}` : `${String(minutes)}:${ss}`
}
