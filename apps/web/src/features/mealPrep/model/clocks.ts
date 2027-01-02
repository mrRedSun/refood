// The timers of a MealPrep as a cook sees them: what rings, what still cooks, and what comes up. Pure.
import {
  longestTimerSeconds,
  type MealPrep,
  type PrepClock,
  type PrepStep,
  type PrepTimer,
  standsAtStart
} from "@refood/domain"
import { idle, isDone, remainingMs, type TimerState } from "@refood/ui"
import { DateTime, Option } from "effect"

/** What the cook needs of a MealPrep to go on. */
export type Cooked = Pick<MealPrep, "content" | "progress">

export interface Cooking {
  /** The step that put it on, from 0. */
  readonly step: number
  readonly timer: PrepTimer
  readonly state: TimerState
  readonly leftMs: number
}

export const timerOf = ({ seconds, state }: PrepClock): TimerState =>
  state._tag === "Running"
    ? { _tag: "Running", durationMs: seconds * 1000, endsAt: DateTime.toEpochMillis(state.endsAt) }
    : { _tag: "Paused", durationMs: seconds * 1000, remainingMs: state.secondsLeft * 1000 }

/** The timers that were started, the one that ends first first. */
export const cookingNow = ({ content, progress }: Cooked, now: number): readonly Cooking[] =>
  progress.timers
    .flatMap((clock) => {
      const timer = content.steps[clock.step]?.timer
      if (timer === undefined) return []
      const state = standsAtStart(clock, timer) ? idle(timer.seconds * 1000) : timerOf(clock)
      return [{ step: clock.step, timer, state, leftMs: remainingMs(state, now) }]
    })
    .toSorted((a, b) => a.leftMs - b.leftMs)

export const hasRung = ({ state }: Cooking, now: number): boolean => isDone(state, now)

/** What to do when it ends. */
export const cueOf = (timer: PrepTimer): string => timer.atEnd ?? timer.name

/** How long a timer has left once `minutes` are added to it, in whole seconds. */
export const extended = ({ leftMs }: Pick<Cooking, "leftMs">, minutes: number): number =>
  Math.min(longestTimerSeconds, Math.max(0, Math.ceil(leftMs / 1000) + minutes * 60))

/** The steps whose timer the cook has been told about, so that it rings once. */
export type Heard = ReadonlySet<number>

/** The server's clock and this one differ a little, which must not ring a timer twice. */
const settledMs = 3_000

/** What rings now. A timer given more time is forgotten, and rings again at its new end. */
export const ringing = (
  cooking: readonly Cooking[],
  heard: Heard,
  now: number
): { readonly heard: Heard; readonly rung: readonly Cooking[] } => {
  const ended = cooking.filter((entry) => hasRung(entry, now))
  const settled = cooking.filter((entry) => heard.has(entry.step) && entry.leftMs < settledMs)
  return {
    heard: new Set([...ended, ...settled].map(({ step }) => step)),
    rung: ended.filter((entry) => !heard.has(entry.step))
  }
}

/** What asks for the cook: a step, or something that has cooked long enough. */
export type Coming =
  | { readonly _tag: "Step"; readonly index: number; readonly step: PrepStep; readonly inMinutes: number }
  | { readonly _tag: "Ends"; readonly cooking: Cooking; readonly inMinutes: number }

export interface Ahead {
  readonly coming: readonly Coming[]
  /** Until everything is put away. */
  readonly minutesLeft: number
}

/**
 * What is ahead from now: the steps not done one after another, each waiting for the timers it waits
 * for, beside what cooks by itself.
 */
export const ahead = ({ content, progress }: Cooked, now: number): Ahead => {
  const cooking = cookingNow({ content, progress }, now)
  const ends = new Map(cooking.map((entry) => [entry.step, entry.leftMs / 60_000]))
  const coming: Coming[] = cooking
    .filter((entry) => !hasRung(entry, now))
    .map((entry) => ({ _tag: "Ends", cooking: entry, inMinutes: entry.leftMs / 60_000 }))
  let at = 0
  let first = true
  for (const [index, step] of content.steps.entries()) {
    if (progress.done.includes(index)) continue
    const starts = Math.max(at, ...(step.waitsFor ?? []).map((named) => ends.get(named) ?? 0))
    // The first of them is the one at hand.
    if (!first) coming.push({ _tag: "Step", index, step, inMinutes: starts })
    first = false
    at = starts + step.minutes
    if (step.timer !== undefined && !ends.has(index)) ends.set(index, at + step.timer.seconds / 60)
  }
  return {
    coming: coming.toSorted((a, b) => a.inMinutes - b.inMinutes),
    minutesLeft: Math.ceil(Math.max(at, ...ends.values())) + content.storingMinutes
  }
}

/** What a step still has to wait for, when something it needs is not ready. */
export const waitingFor = (step: PrepStep, cooking: readonly Cooking[], now: number): Option.Option<Cooking> =>
  Option.fromUndefinedOr(
    cooking.filter((entry) => (step.waitsFor ?? []).includes(entry.step) && !hasRung(entry, now)).at(-1)
  )

/** The steps by the headings the chef gave them; a heading holds until the next one. */
export const sectionAt = (steps: readonly PrepStep[], index: number): Option.Option<string> =>
  Option.fromUndefinedOr(steps[index]?.section).pipe(
    Option.filter(
      (section) => section !== steps.slice(0, index).findLast((step) => step.section !== undefined)?.section
    )
  )
