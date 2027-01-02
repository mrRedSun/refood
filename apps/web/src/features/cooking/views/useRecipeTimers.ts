import { longestTimerSeconds, type RecipeContent } from "@refood/domain"
import { extend, idle, isDone, pause, remainingMs, start, type TimerState } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { TimerEntry } from "../../timers/model.ts"
import { useTimerView } from "../../timers/useTimerView.ts"
import { type Session, type SessionTimer, wholeSeconds } from "../model/session.ts"

/** The timers of a Recipe being cooked, in their view: the one that ends first stands first. */
export const useRecipeTimers = ({
  content,
  session,
  at,
  now,
  change,
  dismiss
}: {
  readonly content: RecipeContent
  readonly session: Session
  readonly at: number
  readonly now: () => number
  readonly change: (step: number, id: string, state: TimerState) => void
  readonly dismiss: (id: string) => void
}) => {
  const words = useI18n().t.timer
  const timers = Object.values(session.timers)
  const wholeMs = ({ id, state, step }: SessionTimer): number => {
    const written = content.steps[step]
    return Option.match(written === undefined ? Option.none() : wholeSeconds(written, step, id), {
      onNone: () => state.durationMs,
      onSome: (seconds) => seconds * 1000
    })
  }
  const entries = timers
    .map((timer): TimerEntry => {
      const title = content.steps[timer.step]?.title
      return {
        id: timer.id,
        name: title ?? words.step(timer.step + 1),
        place: title === undefined ? undefined : words.step(timer.step + 1),
        atEnd: content.steps[timer.step]?.doneWhen,
        mark: undefined,
        state: timer.state,
        // A state set just now can be newer than the last tick, so never show more than the whole.
        leftMs: Math.min(timer.state.durationMs, remainingMs(timer.state, at)),
        wholeMs: wholeMs(timer)
      }
    })
    .toSorted((a, b) => a.leftMs - b.leftMs)
  const set = (id: string, next: (timer: SessionTimer) => TimerState) => {
    const timer = session.timers[id]
    if (timer !== undefined) change(timer.step, id, next(timer))
  }
  return useTimerView(entries, {
    start: (id) => {
      set(id, ({ state }) => (isDone(state, now()) ? state : start(state, now())))
    },
    pause: (id) => {
      set(id, ({ state }) => pause(state, now()))
    },
    extend: (id, minutes) => {
      set(id, ({ state }) => extend(state, minutes, now(), longestTimerSeconds * 1000))
    },
    reset: (id) => {
      set(id, (timer) => idle(wholeMs(timer)))
    },
    clear: dismiss,
    clearAll: () => {
      for (const { id } of timers) dismiss(id)
    }
  })
}
