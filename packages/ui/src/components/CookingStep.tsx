import { motion } from "motion/react"
import { useEffect, useState } from "react"
import { cx } from "../cx.ts"
import { useLatest } from "../hooks/useLatest.ts"
import { Icon, Pause, Play, RotateCcw, Timer } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { IconButton } from "./IconButton.tsx"
import { formatClock, idle, isDone, pause, remainingMs, reset, start, type TimerState } from "./timer.ts"

export interface TimerLabels {
  readonly start: string
  readonly pause: string
  readonly resume: string
  readonly reset: string
  /** Announced, and shown, when the time is up. */
  readonly done: string
}

export interface StepTimerProps {
  readonly durationMs: number
  readonly labels: TimerLabels
  /** The clock; tests pass a fake one. */
  readonly now?: () => number
  /** Called once each time the timer reaches zero, whatever the identity of the function. */
  readonly onDone?: () => void
}

const tickMs = 250
const systemNow = (): number => Date.now()

/** An inline step timer. It keeps its end time and computes what is left on each tick. */
export const StepTimer = ({ durationMs, labels, now = systemNow, onDone }: StepTimerProps) => {
  const [state, setState] = useState<TimerState>(() => idle(durationMs))
  const [at, setAt] = useState(() => now())
  const { reduced, transition } = useSpring("snappy")

  const latestOnDone = useLatest(onDone)

  const running = state._tag === "Running"
  const done = isDone(state, at)

  // The clock ticks only while time is left; at zero the interval stops and the view stays still.
  useEffect(() => {
    if (!running || done) return
    const interval = window.setInterval(() => {
      setAt(now())
    }, tickMs)
    return () => {
      window.clearInterval(interval)
    }
  }, [running, done, now])

  useEffect(() => {
    if (done) latestOnDone.current?.()
  }, [done, latestOnDone])

  const left = remainingMs(state, at)
  const progress = durationMs > 0 ? 1 - left / durationMs : 1

  const toggle = () => {
    const t = now()
    setAt(t)
    setState((current) => (current._tag === "Running" ? pause(current, t) : start(current, t)))
  }

  return (
    <div
      className={cx(
        "flex items-center gap-2 rounded-lg py-1 pl-4 pr-1 transition-colors duration-200",
        done ? "bg-accent-soft text-on-accent-soft" : "bg-surface-muted text-text"
      )}
    >
      <Icon icon={Timer} size={18} className={running && !done ? "text-accent" : undefined} />
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1.5">
        <span role="timer" className="font-mono text-headline tabular-nums">
          {formatClock(left)}
        </span>
        <span className="h-1 overflow-hidden rounded-full bg-border" aria-hidden="true">
          <motion.span
            className="block h-full origin-left rounded-full bg-accent"
            animate={{ scaleX: progress }}
            transition={reduced ? { duration: 0 } : { type: "tween", ease: "linear", duration: tickMs / 1000 }}
          />
        </span>
      </div>
      <span className="sr-only" aria-live="assertive">
        {done ? labels.done : ""}
      </span>
      {done ? (
        <span className="px-2 text-callout font-semibold">{labels.done}</span>
      ) : (
        <motion.span layout transition={transition} className="flex">
          <IconButton
            icon={running ? Pause : Play}
            label={running ? labels.pause : state._tag === "Paused" ? labels.resume : labels.start}
            variant="primary"
            onClick={toggle}
          />
        </motion.span>
      )}
      {state._tag === "Idle" ? null : (
        <IconButton
          icon={RotateCcw}
          label={labels.reset}
          onClick={() => {
            setAt(now())
            setState(reset)
          }}
        />
      )}
    </div>
  )
}

/**
 * The token classes of a step that is followed now and of one that is dimmed around it. Dimming uses
 * token colours rather than opacity, so every text keeps its tested contrast; the theme test reads
 * these pairs.
 */
export const cookingStepTone = {
  regular: { surface: "bg-surface", label: "text-text-muted", text: "text-text" },
  dimmed: { surface: "bg-bg", label: "text-text-muted", text: "text-text-muted" }
} as const

export interface CookingStepProps {
  /** e.g. "Крок 2 з 6", formatted by the caller. */
  readonly stepLabel: string
  /** The step in the infinitive, as a Ukrainian cook writes it. */
  readonly text: string
  readonly timer?: { readonly durationMs: number; readonly labels: TimerLabels }
  readonly current?: boolean
  /** Steps around the current one recede, with colours that still read at 4.5:1. */
  readonly dimmed?: boolean
  readonly now?: () => number
  readonly className?: string
}

/** One step of a CookingSession, large enough to read from across the counter. */
export const CookingStep = ({
  stepLabel,
  text,
  timer,
  current = false,
  dimmed = false,
  now,
  className
}: CookingStepProps) => {
  const tone = cookingStepTone[dimmed ? "dimmed" : "regular"]
  return (
    <article
      aria-current={current ? "step" : undefined}
      className={cx(
        "flex flex-col gap-3 rounded-xl border p-5 transition-colors duration-200",
        tone.surface,
        current ? "border-border-strong" : "border-border",
        className
      )}
    >
      <p className={cx("text-footnote font-medium", tone.label)}>{stepLabel}</p>
      <p className={cx("text-title font-normal", tone.text)}>{text}</p>
      {timer === undefined ? null : (
        <StepTimer durationMs={timer.durationMs} labels={timer.labels} {...(now === undefined ? {} : { now })} />
      )}
    </article>
  )
}
