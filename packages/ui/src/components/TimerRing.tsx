import { useEffect, useState, type ReactNode } from "react"
import { cx } from "../cx.ts"
import { useLatest } from "../hooks/useLatest.ts"
import { Pause, Play, RotateCcw, Timer } from "../icons.tsx"
import { IconButton } from "./IconButton.tsx"
import { formatClock, isDone, pause, remainingMs, reset, start, type TimerState } from "./timer.ts"

export interface TimerLabels {
  /** Says what starts: "Start a timer for 5 min". */
  readonly start: string
  readonly pause: string
  readonly resume: string
  readonly reset: string
  /** Announced, and shown, when the time is up. */
  readonly done: string
}

export interface TimerRingProps {
  readonly value: TimerState
  readonly onValueChange: (state: TimerState) => void
  readonly labels: TimerLabels
  /** What is written beside the ring before the timer starts, such as "20 хв". */
  readonly length: string
  /** The clock; tests pass a fake one. */
  readonly now?: () => number
  /** Called once each time the timer reaches zero, whatever the identity of the function. */
  readonly onDone?: () => void
  /** The larger ring of Cooking Mode and of the dock. */
  readonly large?: boolean
  /** What the timer is for, written under its time. */
  readonly caption?: ReactNode
  /** Where room is short: offers the reset only once the timer is paused. */
  readonly compact?: boolean
}

const tickMs = 250
const systemNow = (): number => Date.now()

/** The clock of a timer, ticking only while time is left. */
export const useTimerClock = (state: TimerState, now: () => number = systemNow) => {
  const [at, setAt] = useState(() => now())
  const running = state._tag === "Running"
  const done = isDone(state, at)
  useEffect(() => {
    if (!running || done) return
    const tick = () => {
      setAt(now())
    }
    // A hidden page slows or stops its timers, so look again the moment it is shown.
    document.addEventListener("visibilitychange", tick)
    const interval = window.setInterval(tick, tickMs)
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [running, done, now])
  // A state set from outside can be newer than the last tick, so never show more than the whole.
  const left = Math.min(state.durationMs, remainingMs(state, at))
  return {
    done,
    left,
    read: () => {
      setAt(now())
    }
  }
}

const signs = { play: Play, pause: Pause, timer: Timer }

/** The ring of a timer, filled as its time passes, with the sign of what pressing it does, or of a timer. */
export const Ring = ({
  progress,
  sign,
  large = false
}: {
  readonly progress: number
  readonly sign: keyof typeof signs
  readonly large?: boolean
}) => {
  const Sign = signs[sign]
  return (
    <span className={cx("relative grid shrink-0 place-items-center", large ? "size-11" : "size-7")}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 26 26" className="absolute inset-0 size-full -rotate-90">
        <circle cx={13} cy={13} r={11.5} fill="none" strokeWidth={2.2} className="stroke-track" />
        {progress > 0 ? (
          <circle
            cx={13}
            cy={13}
            r={11.5}
            fill="none"
            strokeWidth={2.2}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${String(Math.min(100, progress * 100))} 100`}
            className="stroke-accent"
          />
        ) : null}
      </svg>
      <Sign
        aria-hidden="true"
        size={large ? 18 : 11}
        className={cx("text-accent", sign === "timer" ? "" : "fill-current")}
      />
    </span>
  )
}

/**
 * A step's timer, in place: a ring to start and pause it, and the time beside it. It keeps its end
 * time and computes what is left, so it is right after the page slept.
 */
export const TimerRing = ({
  value,
  onValueChange,
  labels,
  length,
  now,
  onDone,
  large = false,
  caption,
  compact = false
}: TimerRingProps) => {
  const clock = now ?? systemNow
  const { done, left, read } = useTimerClock(value, clock)
  const latestOnDone = useLatest(onDone)
  useEffect(() => {
    if (done) latestOnDone.current?.()
  }, [done, latestOnDone])
  const running = value._tag === "Running" && !done
  const idle = value._tag === "Idle"
  return (
    <span className={cx("flex items-center gap-0.5", caption === undefined ? "shrink-0" : "min-w-0")}>
      <button
        type="button"
        aria-label={running ? labels.pause : idle ? labels.start : done ? labels.reset : labels.resume}
        className={cx(
          "-my-1.5 flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-left whitespace-nowrap",
          caption === undefined ? "" : "min-w-0",
          "font-semibold tabular-nums text-text transition-transform duration-150 active:scale-[0.96]",
          large ? "text-headline" : "text-callout"
        )}
        onClick={() => {
          const time = clock()
          read()
          if (done) onValueChange(reset(value))
          else onValueChange(value._tag === "Running" ? pause(value, time) : start(value, time))
        }}
      >
        <Ring
          large={large}
          sign={running ? "pause" : "play"}
          progress={value.durationMs > 0 && !idle ? 1 - left / value.durationMs : 0}
        />
        <span className="flex min-w-0 flex-col">
          {done ? <span>{labels.done}</span> : <span role="timer">{idle ? length : formatClock(left)}</span>}
          {caption}
        </span>
      </button>
      <span className="sr-only" aria-live="assertive">
        {done ? labels.done : ""}
      </span>
      {idle || done || (compact && running) ? null : (
        <IconButton
          icon={RotateCcw}
          label={labels.reset}
          className="-my-1.5"
          onClick={() => {
            read()
            onValueChange(reset(value))
          }}
        />
      )}
    </span>
  )
}
