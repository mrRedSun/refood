// The timers of whatever is being cooked, as their view sees them. Pure.
import { timerFace, type TimerFace, type TimerState } from "@refood/ui"
import { Option } from "effect"
import type { ReactNode } from "react"

export interface TimerEntry {
  readonly id: string
  readonly name: string
  /** Where it stands, or which step it belongs to. */
  readonly place: string | undefined
  /** What to do when it ends. */
  readonly atEnd: string | undefined
  readonly mark: ReactNode
  readonly state: TimerState
  readonly leftMs: number
  /** What Reset brings it back to. */
  readonly wholeMs: number
}

export const faceOfEntry = ({ leftMs, state }: TimerEntry): TimerFace => timerFace(state, leftMs)

/** The timer on the large tile: the one asked for, or the first one left once that is gone. */
export const shownEntry = (entries: readonly TimerEntry[], asked: Option.Option<string>): Option.Option<TimerEntry> =>
  Option.flatMap(asked, (id) => Option.fromUndefinedOr(entries.find((entry) => entry.id === id) ?? entries[0]))

/** What the two small controls change, in minutes. A timer that has ended has nothing to take from. */
export const changesOf = (face: TimerFace): readonly [number, number] => (face === "ended" ? [1, 5] : [-1, 5])
