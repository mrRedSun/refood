import { isDone, pause, remainingMs, start, type TimerState } from "@refood/ui"
import { useEffect, useMemo, useState } from "react"
import { runs, steps, type Run, type RunId } from "./sample.ts"

/** Putting everything away comes after the last step. */
export const storingMinutes = 17

const minute = 60_000

export interface Running {
  readonly run: Run
  readonly state: TimerState
  readonly left: number
  readonly rung: boolean
}

type Timers = Readonly<Partial<Record<RunId, TimerState>>>

const spent = (from: number, to: number): number => steps.slice(from, to).reduce((sum, step) => sum + step.minutes, 0)

/** What is on the heat when a cook who kept to the estimates is `into` minutes into `step`. */
const timersAt = (step: number, into: number, rung: RunId | undefined, now: number): Timers =>
  Object.fromEntries(
    runs.flatMap((run) => {
      if (run.from >= step) return []
      const left = run.id === rung ? 0 : run.minutes - spent(run.from + 1, step) - into
      if (left <= 0 && run.id !== rung) return []
      const state: TimerState = {
        _tag: "Running",
        durationMs: run.minutes * minute,
        // Not on the whole minute, as no clock in a kitchen ever is.
        endsAt: now + left * minute - (run.id === rung ? 0 : run.minutes * 433)
      }
      return [[run.id, state] as const]
    })
  )

export type Coming =
  | { readonly _tag: "Step"; readonly index: number; readonly inMinutes: number }
  | { readonly _tag: "Ends"; readonly running: Running; readonly inMinutes: number }

export type CookSheet =
  | { readonly _tag: "None" }
  | { readonly _tag: "Steps" }
  | { readonly _tag: "Chef" }
  | { readonly _tag: "Timer"; readonly run: RunId }

export interface CookStart {
  readonly step: number
  readonly into: number
  readonly rung: RunId | undefined
}

export const useCook = (begin: CookStart, onFinish: () => void) => {
  const [now, setNow] = useState(() => Date.now())
  const [step, setStep] = useState(begin.step)
  const [timers, setTimers] = useState<Timers>(() => timersAt(begin.step, begin.into, begin.rung, now))
  const [sheet, setSheet] = useState<CookSheet>({ _tag: "None" })

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now())
    }, 250)
    return () => {
      window.clearInterval(interval)
    }
  }, [])

  const running = useMemo(
    (): readonly Running[] =>
      runs
        .flatMap((run) => {
          const state = timers[run.id]
          return state === undefined ? [] : [{ run, state, left: remainingMs(state, now), rung: isDone(state, now) }]
        })
        .sort((one, other) => one.left - other.left),
    [timers, now]
  )

  const current = steps[step] ?? steps[0]
  if (current === undefined) throw new Error("The sample has no steps.")
  const starts = runs.find((run) => run.from === step && timers[run.id] === undefined)

  const coming: readonly Coming[] = [
    ...running
      .filter(({ rung }) => !rung)
      .map((entry): Coming => ({ _tag: "Ends", running: entry, inMinutes: Math.ceil(entry.left / minute) })),
    ...steps.flatMap((_, index): readonly Coming[] =>
      index > step
        ? [{ _tag: "Step", index, inMinutes: spent(step, index) - (step === begin.step ? begin.into : 0) }]
        : []
    )
  ].sort((one, other) => one.inMinutes - other.inMinutes)

  const put = (id: RunId, state: TimerState) => {
    setTimers((all) => ({ ...all, [id]: state }))
  }

  return {
    step,
    current,
    starts,
    running,
    calm: running.filter(({ rung }) => !rung),
    rung: running.filter(({ rung }) => rung),
    coming,
    minutesLeft: spent(step, steps.length) + storingMinutes - (step === begin.step ? begin.into : 0),
    sheet,
    setSheet,
    close: () => {
      setSheet({ _tag: "None" })
    },
    goTo: (index: number) => {
      setStep(index)
      setSheet({ _tag: "None" })
    },
    back: () => {
      setStep((at) => Math.max(0, at - 1))
    },
    /** One press ends the step, and starts the timer of what it put on the heat. */
    advance: () => {
      if (starts !== undefined) {
        put(starts.id, start({ _tag: "Idle", durationMs: starts.minutes * minute }, Date.now()))
        setNow(Date.now())
      }
      if (step === steps.length - 1) onFinish()
      else setStep(step + 1)
    },
    toggle: ({ run, state }: Running) => {
      put(run.id, state._tag === "Running" ? pause(state, now) : start(state, now))
    },
    extend: ({ run, state, left }: Running, minutes: number) => {
      const more = Math.max(0, left + minutes * minute)
      put(
        run.id,
        state._tag === "Paused"
          ? { _tag: "Paused", durationMs: Math.max(state.durationMs, more), remainingMs: more }
          : { _tag: "Running", durationMs: Math.max(state.durationMs, more), endsAt: now + more }
      )
    },
    end: (id: RunId) => {
      setTimers((all) => ({ ...all, [id]: undefined }))
      setSheet({ _tag: "None" })
    }
  }
}

export type Cook = ReturnType<typeof useCook>
