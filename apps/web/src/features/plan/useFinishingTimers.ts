import type { MealSlotId, RecipeRevisionId, Servings } from "@refood/domain"
import type { TimerState } from "@refood/ui"
import { Option } from "effect"
import { useEffect, useState } from "react"
import { createChime } from "../cooking/chime.ts"
import { sessionReducer, startSession, timerId, timerState } from "../cooking/model/session.ts"
import { heldWhile } from "../timerReports/model/places.ts"
import { pageOnScreen, useTimerStore } from "../timerReports/TimerReports.tsx"
import { encodeFinishing, restoreFinishing } from "./finishingTimers.ts"

/** Where a finishing guide keeps its timers: per meal, apart from any CookingSession of the Recipe. */
const keyOf = (slotId: MealSlotId): string => `refood.finishing.${slotId}`

interface Finished {
  readonly slotId: MealSlotId
  /** The revision the finishing steps count the ingredients of. */
  readonly revisionId: RecipeRevisionId
  readonly stepCount: number
  readonly servings: Servings
  /** The dish, and what each step's timer is for, to say when one ends with the app closed. */
  readonly name: string
  readonly cues: readonly string[]
  /** The meal was eaten, so its timers tell nobody any more. */
  readonly over: boolean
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
export const useFinishingTimers = ({ slotId, revisionId, stepCount, servings, name, cues, over }: Finished) => {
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

  const store = useTimerStore()
  const [path] = useState(pageOnScreen)
  useEffect(() => {
    const timers = over
      ? []
      : Object.values(session.timers).flatMap(({ id, state, step }) =>
          heldWhile(state, { key: id, cue: cues[step] ?? "", dish: name, path })
        )
    store.put(`finishing-${slotId}`, { _tag: "Own", timers, rings: true })
    // Left, the guide is silent, and its timers run on.
    return () => {
      store.put(`finishing-${slotId}`, { _tag: "Own", timers, rings: false })
    }
  }, [store, session, slotId, name, cues, path, over])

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
