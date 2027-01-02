// What this page knows of the timers that run, by the place that keeps them. Pure.
import {
  AppPath,
  BrowserTimer,
  MealPrepId,
  mostBrowserTimers,
  TimerEnd,
  timerNoticeLimit,
  timerWords
} from "@refood/domain"
import type { TimerState } from "@refood/ui"
import { DateTime, Duration, Schema } from "effect"

/** A timer that runs, or ran out and was not put away yet. `endsAt` is by this browser's clock. */
export interface HeldTimer {
  readonly key: string
  readonly endsAt: number
  readonly cue: string
  readonly dish: string
  /** The page that shows it. */
  readonly path: string
}

export type Place =
  /** Timers that only this browser knows. `rings`: the page makes a sound when one ends. */
  | { readonly _tag: "Own"; readonly timers: readonly HeldTimer[]; readonly rings: boolean }
  /** The timers of a MealPrep, which the server holds itself, and which ring here as well. */
  | { readonly _tag: "Shared"; readonly mealPrepId: MealPrepId; readonly endsAt: readonly number[] }

export type Places = ReadonlyMap<string, Place>

/** The timer as a place holds it while it runs; none while it is paused or not started. */
export const heldWhile = (state: TimerState, timer: Omit<HeldTimer, "endsAt">): readonly HeldTimer[] =>
  state._tag === "Running" ? [{ ...timer, endsAt: state.endsAt }] : []

/**
 * The timers the server should hold, those that end first first. One that just ended stays among
 * them: left out, it would be taken back before the other devices are told of it.
 */
export const worthSaying = (timers: readonly HeldTimer[], now: number): readonly HeldTimer[] =>
  timers
    .filter(({ endsAt }) => endsAt > now - Duration.toMillis(timerNoticeLimit))
    .toSorted((a, b) => a.endsAt - b.endsAt)
    .slice(0, mostBrowserTimers)

const isAppPath = Schema.is(AppPath)

export const toBrowserTimer = ({ cue, dish, endsAt, key, path }: HeldTimer): BrowserTimer =>
  BrowserTimer.make({
    key,
    endsAt: DateTime.makeUnsafe(endsAt),
    ...timerWords(cue, dish),
    path: isAppPath(path) ? path : "/"
  })

export interface Ringing {
  readonly at: number
  readonly end: TimerEnd
}

/** Every end that makes a sound on this page. */
export const ringingAt = (places: Places): readonly Ringing[] =>
  [...places].flatMap(([source, place]): readonly Ringing[] => {
    switch (place._tag) {
      case "Own":
        return place.rings
          ? place.timers.map(({ endsAt, key }) => ({
              at: endsAt,
              end: TimerEnd.cases.Browser.make({ source, key, endsAt: DateTime.makeUnsafe(endsAt) })
            }))
          : []
      case "Shared":
        return place.endsAt.map((at) => ({
          at,
          end: TimerEnd.cases.MealPrep.make({ mealPrepId: place.mealPrepId, endsAt: DateTime.makeUnsafe(at) })
        }))
    }
  })
