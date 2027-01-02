import { clearingTimers, type MealPrepView, PrepEvent } from "@refood/domain"
import type { TimerEntry } from "../../timers/model.ts"
import { useTimerView } from "../../timers/useTimerView.ts"
import { extended, type Cooking } from "../model/clocks.ts"
import { DishMark } from "../parts.tsx"

/** The timers of a MealPrep in their view. Each is known by the step that put it on. */
export const usePrepTimers = ({
  view,
  cooking,
  did,
  prime
}: {
  readonly view: MealPrepView
  readonly cooking: readonly Cooking[]
  readonly did: (...events: readonly PrepEvent[]) => void
  /** Lets the bell ring later; called from a tap that sets a timer going. */
  readonly prime: () => void
}) => {
  const { content, progress } = view.mealPrep
  const entries = cooking.map(({ leftMs, state, step, timer }): TimerEntry => {
    const dish = content.steps[step]?.dishes[0] ?? 0
    return {
      id: String(step),
      name: timer.name,
      place: timer.where,
      atEnd: timer.atEnd,
      mark: <DishMark dish={dish} name={content.dishes[dish]?.name ?? timer.name} size="lg" />,
      state,
      leftMs,
      wholeMs: timer.seconds * 1000
    }
  })
  /** What was decided about one timer, when it is still there. */
  const at = (id: string, event: (entry: Cooking) => PrepEvent) => {
    const entry = cooking.find(({ step }) => String(step) === id)
    if (entry !== undefined) did(event(entry))
  }
  const { TimerPaused, TimerReset, TimerResumed, TimerSet, TimerStopped } = PrepEvent.cases
  return useTimerView(entries, {
    start: (id) => {
      prime()
      at(id, ({ step }) => TimerResumed.make({ step }))
    },
    pause: (id) => {
      at(id, ({ step }) => TimerPaused.make({ step }))
    },
    extend: (id, minutes) => {
      prime()
      at(id, (entry) => TimerSet.make({ step: entry.step, secondsLeft: extended(entry, minutes) }))
    },
    reset: (id) => {
      at(id, ({ step }) => TimerReset.make({ step }))
    },
    clear: (id) => {
      at(id, ({ step }) => TimerStopped.make({ step }))
    },
    clearAll: () => {
      did(...clearingTimers(progress))
    }
  })
}
