// The MealPrep cooked on this device. The server holds how far it is; what the cook just tapped is
// shown at once and sent after, so a weak connection in the kitchen never holds the cooking up. Pure.
import {
  type MealPrepId,
  type MealPrepView,
  nextPrepStep,
  PrepEvent,
  type PrepProgress,
  standsAtStart,
  withPrepEvent
} from "@refood/domain"
import { remainingMs } from "@refood/ui"
import { DateTime, Option, Result } from "effect"
import { extended, timerOf } from "./clocks.ts"

export interface Pending {
  readonly event: PrepEvent
  /** When the cook did it, by this device's clock. */
  readonly at: number
}

export type Following<E> =
  | { readonly _tag: "None" }
  | { readonly _tag: "Opening"; readonly id: MealPrepId }
  | { readonly _tag: "Failed"; readonly id: MealPrepId; readonly error: E }
  | {
      readonly _tag: "Cooking"
      readonly id: MealPrepId
      /** As the server last told it. */
      readonly told: MealPrepView
      /** What it has not heard of yet, oldest first. */
      readonly pending: readonly Pending[]
      /** The last attempt to send did not get through. */
      readonly unsaved: boolean
    }

export type Cooking<E> = Extract<Following<E>, { readonly _tag: "Cooking" }>

const withEvent = (view: MealPrepView, progress: PrepProgress, { at, event }: Pending): PrepProgress =>
  Result.getOrElse(withPrepEvent(view.mealPrep.content.steps, progress, event, DateTime.makeUnsafe(at)), () => progress)

const withProgress = (view: MealPrepView, progress: PrepProgress): MealPrepView => {
  const mealPrep = { ...view.mealPrep, progress }
  return { ...view, mealPrep, nextStep: nextPrepStep(mealPrep) }
}

/** The MealPrep with everything the cook did on this device, told to the server or not. */
export const shown = <E>({ told, pending }: Pick<Cooking<E>, "told" | "pending">): MealPrepView =>
  pending.length === 0
    ? told
    : withProgress(
        told,
        pending.reduce((progress, entry) => withEvent(told, progress, entry), told.mealPrep.progress)
      )

/** Whether an event sets a clock going or says how long it has left, which depends on when it is heard. */
const setsClock = ({ _tag }: PrepEvent): boolean => {
  switch (_tag) {
    case "TimerStarted":
    case "TimerPaused":
    case "TimerResumed":
    case "TimerSet":
      return true
    case "StepDone":
    case "StepReopened":
    case "TimerReset":
    case "TimerStopped":
      return false
  }
}

/** An event this late would start or stop a clock at the wrong time. */
const lateMs = 2_000

/**
 * The server starts a clock when it hears of it. When that was late, this says how long was really
 * left, unless the cook has touched the timer again since.
 */
export const correction = <E>(cooking: Cooking<E>, now: number): Option.Option<Pending> => {
  const [sent, ...rest] = cooking.pending
  if (sent === undefined || now - sent.at < lateMs) return Option.none()
  const { event } = sent
  if (!setsClock(event)) return Option.none()
  if (rest.some((entry) => entry.event.step === event.step)) return Option.none()
  const clock = shown(cooking).mealPrep.progress.timers.find((entry) => entry.step === event.step)
  return Option.map(Option.fromUndefinedOr(clock), (entry) => ({
    event: PrepEvent.cases.TimerSet.make({
      step: event.step,
      secondsLeft: extended({ leftMs: remainingMs(timerOf(entry), now) }, 0)
    }),
    at: now
  }))
}

export type FollowEvent<E> =
  | { readonly _tag: "Opened"; readonly id: MealPrepId }
  | { readonly _tag: "Told"; readonly view: MealPrepView }
  | { readonly _tag: "NotTold"; readonly error: E }
  | { readonly _tag: "Did"; readonly event: PrepEvent; readonly now: number }
  /** The oldest event reached the server, which answers what it knows now. */
  | { readonly _tag: "Saved"; readonly progress: PrepProgress; readonly now: number }
  | { readonly _tag: "NotSaved" }
  /** The server does not take what was done here: the MealPrep is another by now. */
  | { readonly _tag: "Refused" }
  | { readonly _tag: "Left" }

export const followReducer = <E>(state: Following<E>, event: FollowEvent<E>): Following<E> => {
  switch (event._tag) {
    case "Opened":
      return state._tag === "Cooking" && state.id === event.id ? state : { _tag: "Opening", id: event.id }
    case "Told": {
      const { id, archivedAt } = event.view.mealPrep
      if (state._tag === "None" || state.id !== id) return state
      // Finished or ended, here or on another device: nothing is left to follow.
      if (Option.isSome(archivedAt)) return { _tag: "None" }
      // What was done at a step means nothing once the steps were written anew.
      const same = state._tag === "Cooking" && state.told.mealPrep.revisionId === event.view.mealPrep.revisionId
      return same
        ? { ...state, told: event.view }
        : { _tag: "Cooking", id, told: event.view, pending: [], unsaved: false }
    }
    case "NotTold":
      // What is on screen stays there; only an opening has nothing to show.
      return state._tag === "Opening" ? { _tag: "Failed", id: state.id, error: event.error } : state
    case "Did":
      return state._tag === "Cooking"
        ? { ...state, pending: [...state.pending, { event: event.event, at: event.now }] }
        : state
    case "Saved": {
      if (state._tag !== "Cooking") return state
      const set = Option.toArray(correction(state, event.now))
      return {
        ...state,
        told: withProgress(state.told, event.progress),
        pending: [...set, ...state.pending.slice(1)],
        unsaved: false
      }
    }
    case "NotSaved":
      return state._tag === "Cooking" ? { ...state, unsaved: true } : state
    case "Refused":
      return state._tag === "Cooking" ? { ...state, pending: [], unsaved: false } : state
    case "Left":
      return { _tag: "None" }
  }
}

/** Whether there is anything to come back to. Without it, leaving leaves nothing behind. */
export const begun = ({ mealPrep: { progress, finished } }: MealPrepView): boolean =>
  progress.done.length > 0 || progress.timers.length > 0 || finished.length > 0

/** What passing a step by does: it is done, and a timer it has is left out. */
export const passingBy = (step: number): readonly PrepEvent[] => [PrepEvent.cases.StepDone.make({ step })]

/** What pressing the one big button does at a step: the step is done, and what it put on starts to count. */
export const advancing = (view: MealPrepView, step: number): readonly PrepEvent[] => [
  ...(startsTimer(view, step) ? [PrepEvent.cases.TimerStarted.make({ step })] : []),
  ...passingBy(step)
]

/** Whether the step has a timer that does not count: never started, taken away, or set back to its start. */
const awaitsTimer = ({ mealPrep: { content, progress } }: MealPrepView, step: number): boolean => {
  const timer = content.steps[step]?.timer
  const clock = progress.timers.find((entry) => entry.step === step)
  return timer !== undefined && (clock === undefined || standsAtStart(clock, timer))
}

export const startsTimer = (view: MealPrepView, step: number): boolean =>
  awaitsTimer(view, step) && !view.mealPrep.progress.done.includes(step)

/** The timer a step that is done already can still start: the cook passed it by, or took it away. */
export const startsLater = (view: MealPrepView, step: number): boolean =>
  awaitsTimer(view, step) && view.mealPrep.progress.done.includes(step)

/** The step Back goes to: the last one done before the one at hand. */
export const previousStep = ({ mealPrep: { content, progress }, nextStep }: MealPrepView): Option.Option<number> => {
  const at = Option.getOrElse(nextStep, () => content.steps.length)
  return Option.fromUndefinedOr(progress.done.filter((step) => step < at).at(-1))
}

/** The step that follows once `step` is done, none when it is the last one left. */
export const stepAfter = ({ mealPrep: { content, progress } }: MealPrepView, step: number): Option.Option<number> => {
  const at = content.steps.findIndex((_, index) => index !== step && !progress.done.includes(index))
  return at === -1 ? Option.none() : Option.some(at)
}
