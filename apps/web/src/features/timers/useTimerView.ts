import { Option } from "effect"
import { useState } from "react"
import { shownEntry, type TimerEntry } from "./model.ts"

/** What the cook can do to a timer, whoever keeps it. */
export interface TimerActions {
  /** Starts it, or lets it go on. */
  readonly start: (id: string) => void
  readonly pause: (id: string) => void
  readonly extend: (id: string, minutes: number) => void
  readonly reset: (id: string) => void
  /** Takes it away, whether it has ended or not. Its step stays as it is. */
  readonly clear: (id: string) => void
  readonly clearAll: () => void
}

/** Which timer is looked at, if any. With the last one gone the view closes, and stays closed. */
export const useTimerView = (entries: readonly TimerEntry[], actions: TimerActions) => {
  const [asked, setAsked] = useState<Option.Option<string>>(Option.none())
  const [asking, setAsking] = useState(false)
  if (Option.isSome(asked) && entries.length === 0) setAsked(Option.none())
  if (asking && entries.length < 2) setAsking(false)
  return {
    entries,
    actions,
    shown: shownEntry(entries, asked),
    open: (id: string) => {
      setAsked(Option.some(id))
    },
    close: () => {
      setAsked(Option.none())
      setAsking(false)
    },
    /** Whether the question before every timer goes is on screen. */
    asking,
    setAsking
  }
}

export type TimerViewState = ReturnType<typeof useTimerView>
