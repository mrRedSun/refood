import { type RecipeStep, type Servings, stepWords } from "@refood/domain"
import { idle, isDone, type TimerState } from "@refood/ui"
import { Option } from "effect"
import { findDurations } from "./duration.ts"

/** The durations a step offers as timers, in seconds: those in its text, then its stored timer. */
export const stepDurations = (step: RecipeStep): readonly number[] => {
  const written = findDurations(stepWords(step)).map((match) => match.seconds)
  return Option.match(step.timerSeconds, {
    onNone: () => written,
    onSome: (stored) => (written.includes(stored) ? written : [...written, stored])
  })
}

/** How long the timer with this id is meant to take, as its step says. */
export const wholeSeconds = (step: RecipeStep, position: number, id: string): Option.Option<number> =>
  Option.fromUndefinedOr(stepDurations(step).find((_, index) => timerId(position, index) === id))

/** What to do when a timer of the step ends: how to tell it is done, else what the step is. */
export const cueOf = (step: RecipeStep): string => step.doneWhen ?? step.title ?? stepWords(step)

export interface SessionTimer {
  /** `step:index`, one per duration of a step. */
  readonly id: string
  readonly step: number
  readonly state: TimerState
  /** When it ran out, once the session has seen that. */
  readonly finishedAt: Option.Option<number>
}

/** A CookingSession: the step in view, the servings, the ticked ingredients and every timer. */
export interface Session {
  readonly step: number
  readonly stepCount: number
  readonly servings: Servings
  readonly checked: ReadonlySet<number>
  readonly timers: Readonly<Record<string, SessionTimer>>
}

export type SessionEvent =
  | { readonly _tag: "WentTo"; readonly step: number }
  | { readonly _tag: "Scaled"; readonly servings: Servings }
  | { readonly _tag: "Checked"; readonly ingredient: number; readonly on: boolean }
  | { readonly _tag: "TimerChanged"; readonly id: string; readonly step: number; readonly state: TimerState }
  | { readonly _tag: "Ticked"; readonly now: number }
  | { readonly _tag: "Dismissed"; readonly id: string }

export const startSession = (stepCount: number, servings: Servings): Session => ({
  step: 0,
  stepCount,
  servings,
  checked: new Set(),
  timers: {}
})

export const timerId = (step: number, index: number): string => `${String(step)}:${String(index)}`

export const timerState = (session: Session, id: string, seconds: number): TimerState =>
  session.timers[id]?.state ?? idle(seconds * 1000)

/** Timers that have reached zero since they were last looked at. */
export const newlyDone = (session: Session, now: number): readonly SessionTimer[] =>
  Object.values(session.timers).filter((timer) => Option.isNone(timer.finishedAt) && isDone(timer.state, now))

export const sessionReducer = (session: Session, event: SessionEvent): Session => {
  switch (event._tag) {
    case "WentTo":
      return { ...session, step: Math.min(Math.max(0, event.step), Math.max(0, session.stepCount - 1)) }
    case "Scaled":
      return { ...session, servings: event.servings }
    case "Checked": {
      const checked = new Set(session.checked)
      if (event.on) checked.add(event.ingredient)
      else checked.delete(event.ingredient)
      return { ...session, checked }
    }
    case "TimerChanged":
      return {
        ...session,
        timers: {
          ...session.timers,
          [event.id]: { id: event.id, step: event.step, state: event.state, finishedAt: Option.none() }
        }
      }
    case "Ticked": {
      const done = newlyDone(session, event.now)
      if (done.length === 0) return session
      const timers = { ...session.timers }
      for (const timer of done) {
        // When it ran out, which after a locked screen is earlier than now.
        const at = timer.state._tag === "Running" ? timer.state.endsAt : event.now
        timers[timer.id] = { ...timer, finishedAt: Option.some(at) }
      }
      return { ...session, timers }
    }
    case "Dismissed": {
      const timers = Object.fromEntries(Object.entries(session.timers).filter(([id]) => id !== event.id))
      return { ...session, timers }
    }
  }
}
