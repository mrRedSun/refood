import type { MealSlotId, RecipeRevisionId, Servings } from "@refood/domain"
import type { TimerState } from "@refood/ui"
import { Option } from "effect"
import { useEffect, useState } from "react"
import { createChime } from "../cooking/chime.ts"
import { sessionReducer, startSession, timerId, timerState } from "../cooking/model/session.ts"
import { encodeFinishing, restoreFinishing } from "./finishingTimers.ts"

/** Where a finishing guide keeps its timers: per meal, apart from any CookingSession of the Recipe. */
const keyOf = (slotId: MealSlotId): string => `refood.finishing.${slotId}`

interface Finished {
  readonly slotId: MealSlotId
  /** The revision the finishing steps count the ingredients of. */
  readonly revisionId: RecipeRevisionId
  readonly stepCount: number
  readonly servings: Servings
}

// A browser that refuses storage keeps the timers for as long as the page lives, which is no error.
const read = (key: string): Option.Option<string> => {
  try {
    return Option.fromNullOr(window.localStorage.getItem(key))
  } catch {
    return Option.none()
  }
}

const keep = (key: string, text: string): void => {
  try {
    window.localStorage.setItem(key, text)
  } catch {
    // Refused: see above.
  }
}

/** The timers of a finishing guide, which survive leaving it and a locked screen, and their chime. */
export const useFinishingTimers = ({ slotId, revisionId, stepCount, servings }: Finished) => {
  const [chime] = useState(createChime)
  const [session, setSession] = useState(() =>
    Option.getOrElse(
      Option.flatMap(read(keyOf(slotId)), (text) =>
        restoreFinishing(text, { revisionId, stepCount, servings, now: Date.now() })
      ),
      () => startSession(stepCount, servings)
    )
  )
  useEffect(() => {
    if (Object.keys(session.timers).length > 0) {
      keep(keyOf(slotId), encodeFinishing(session.timers, revisionId, Date.now()))
    }
  }, [session, slotId, revisionId])
  useEffect(() => chime.close, [chime])

  return {
    state: (step: number, index: number, seconds: number): TimerState =>
      timerState(session, timerId(step, index), seconds),
    change: (step: number, index: number, state: TimerState) => {
      // From the tap that starts it, so the browser lets it ring later.
      chime.prime()
      setSession((current) => sessionReducer(current, { _tag: "TimerChanged", id: timerId(step, index), step, state }))
    },
    ring: chime.ring
  }
}
