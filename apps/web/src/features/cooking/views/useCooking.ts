import { scaleRecipe, Servings, type RecipeContent } from "@refood/domain"
import { start, type TimerState } from "@refood/ui"
import { Option } from "effect"
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { useOnline } from "../../../app/useOnline.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { RecipeRecord } from "../../recipes/api/RecipeApi.ts"
import type { Chime } from "../chime.ts"
import { newlyDone, sessionReducer, startSession, stepDurations, timerId, timerState } from "../model/session.ts"
import { encodeSession, hasProgress, restoreSession } from "../model/stored.ts"
import { sessionStore } from "../sessionStore.ts"
import { useWakeLock } from "../useWakeLock.ts"
import { useUsedFromPantry } from "../useUsedFromPantry.ts"

export interface CookingProps {
  readonly recipe: RecipeRecord
  /** The text on screen, in the language being cooked in, at the Recipe's own servings. */
  readonly content: RecipeContent
  readonly initialServings: Servings
  readonly onExit: () => void
  readonly now: () => number
  readonly chime: () => Chime
}

/** `used` is the offer to take what was cooked with out of the Pantry. */
export type CookingSheet = "none" | "ingredients" | "chef" | "help" | "used"

/** A CookingSession on screen: its step, servings, timers and the one clock that rings them. */
export const useCooking = ({ recipe, content, initialServings, onExit, now, chime }: CookingProps) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cooking
  const wake = useWakeLock()
  const online = useOnline()
  // What an earlier page left of this cooking, such as one the phone dropped from the background.
  const [session, dispatch] = useReducer(sessionReducer, undefined, () =>
    sessionStore.read(recipe.id).pipe(
      Option.flatMap((text) =>
        restoreSession(text, { revisionId: recipe.revisionId, stepCount: content.steps.length, now: now() })
      ),
      Option.getOrElse(() => startSession(content.steps.length, initialServings))
    )
  )
  const [at, setAt] = useState(() => now())
  const [sheet, setSheet] = useState<CookingSheet>("none")
  const [bell] = useState(chime)
  const [announcement, setAnnouncement] = useState("")
  const scaled = useMemo(() => scaleRecipe(content, session.servings), [content, session.servings])
  // The Recipe as written, which nutrition is counted from while its translation is cooked.
  const counted = useMemo(() => scaleRecipe(recipe.content, session.servings), [recipe.content, session.servings])
  const running = Object.values(session.timers).some(
    (timer) => timer.state._tag === "Running" && Option.isNone(timer.finishedAt)
  )
  const sessionRef = useRef(session)
  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(
    () => () => {
      bell.close()
    },
    [bell]
  )

  // Set once the cook leaves on purpose, so nothing still on screen writes the session back.
  const left = useRef(false)
  const forget = useCallback(() => {
    left.current = true
    sessionStore.remove(recipe.id)
  }, [recipe.id])

  useEffect(() => {
    if (left.current) return
    if (hasProgress(session, initialServings)) {
      sessionStore.write(recipe.id, encodeSession(session, recipe.revisionId, now()))
    } else sessionStore.remove(recipe.id)
  }, [session, initialServings, recipe.id, recipe.revisionId, now])

  // Going back, by the browser's button or a swipe, is leaving on purpose too. A reload is not.
  useEffect(() => {
    window.addEventListener("popstate", forget)
    return () => {
      window.removeEventListener("popstate", forget)
    }
  }, [forget])

  // A restored timer must still ring, and a browser lets sound start only after a tap or a key.
  const [restoredRunning] = useState(() => running)
  useEffect(() => {
    if (!restoredRunning) return
    const prime = () => {
      bell.prime()
    }
    const options = { once: true, capture: true }
    window.addEventListener("pointerdown", prime, options)
    window.addEventListener("keydown", prime, options)
    return () => {
      window.removeEventListener("pointerdown", prime, options)
      window.removeEventListener("keydown", prime, options)
    }
  }, [restoredRunning, bell])

  // One clock for every timer, so one on another step still rings.
  useEffect(() => {
    if (!running) return
    const tick = () => {
      const time = now()
      setAt(time)
      const done = newlyDone(sessionRef.current, time)
      if (done.length === 0) return
      // The ref moves on at once, so the next tick cannot ring the same timer again.
      sessionRef.current = sessionReducer(sessionRef.current, { _tag: "Ticked", now: time })
      dispatch({ _tag: "Ticked", now: time })
      bell.ring()
      // The step on screen announces its own timer; this speaks for the others.
      const elsewhere = done.filter((timer) => timer.step !== sessionRef.current.step)
      setAnnouncement(elsewhere.map((timer) => words.finished(timer.step + 1, new Date(time))).join(". "))
    }
    document.addEventListener("visibilitychange", tick)
    const interval = window.setInterval(tick, 250)
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [running, now, bell, words])

  const change = useCallback(
    (step: number, id: string, state: TimerState) => {
      bell.prime()
      setAt(now())
      dispatch({ _tag: "TimerChanged", id, step, state })
    },
    [bell, now]
  )

  const go = useCallback((step: number) => {
    dispatch({ _tag: "WentTo", step })
  }, [])

  const current = scaled.steps[session.step]
  const last = session.step >= scaled.steps.length - 1

  const pantry = useUsedFromPantry(scaled.ingredients, last)
  /** Leaving, or finishing: the next Cooking Mode of this Recipe starts afresh. */
  const leave = () => {
    forget()
    onExit()
  }

  /** Starts the timer of a written duration in the step on screen. */
  const startTimer = (index: number) => {
    if (current === undefined) return
    const seconds = stepDurations(current)[index] ?? 0
    const id = timerId(session.step, index)
    const state = timerState(session, id, seconds)
    // A timer that is running, or has rung, is left alone.
    if (state._tag !== "Running") change(session.step, id, start(state, now()))
  }

  return {
    recipe,
    onExit: leave,
    /** Done cooking: offers to take what was used out of the Pantry, when it can. */
    finish: () => {
      if (online && pantry.used.length > 0) setSheet("used")
      else leave()
    },
    pantry,
    now,
    locale,
    wake,
    session,
    scaled,
    counted,
    current,
    last,
    at,
    sheet,
    setSheet,
    announcement,
    change,
    startTimer,
    go,
    scale: (value: number) => {
      dispatch({ _tag: "Scaled", servings: Servings.make(value) })
    },
    check: (ingredient: number, on: boolean) => {
      dispatch({ _tag: "Checked", ingredient, on })
    },
    dismiss: (id: string) => {
      dispatch({ _tag: "Dismissed", id })
    },
    /** Timers running or rung that the step on screen does not show. */
    others: Object.values(session.timers).filter(
      (timer) => timer.state._tag === "Running" && (timer.step !== session.step || Option.isSome(timer.finishedAt))
    )
  }
}

export type CookingControls = ReturnType<typeof useCooking>
