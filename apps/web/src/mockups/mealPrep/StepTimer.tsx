import { TimerRing, type TimerState } from "@refood/ui"
import { useState } from "react"
import { useWords } from "./words.ts"

/** A short wait inside a step, beside the words that ask for it. */
export const StepTimer = ({ minutes, spent }: { readonly minutes: number; readonly spent?: number }) => {
  const { w } = useWords()
  const [timer, setTimer] = useState<TimerState>(() => {
    const durationMs = minutes * 60_000
    return spent === undefined
      ? { _tag: "Idle", durationMs }
      : { _tag: "Running", durationMs, endsAt: Date.now() + durationMs - spent * 1000 }
  })
  return (
    <TimerRing
      large
      value={timer}
      onValueChange={setTimer}
      length={w.minutes(minutes)}
      labels={{
        start: w.startTimer(minutes),
        pause: w.timerPause,
        resume: w.timerResume,
        reset: w.reset,
        done: w.rung
      }}
    />
  )
}
