import { scaleRecipe, Servings, stepWords, type RecipeContent, type RecipeStep } from "@refood/domain"
import { start, type TimerState } from "@refood/ui"
import { Option } from "effect"
import { useCallback, useMemo, useState } from "react"
import { useOnline } from "../../../app/useOnline.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { RecipeRecord } from "../../recipes/api/RecipeApi.ts"
import { useKitchen, useTicking } from "../Kitchen.tsx"
import { hasProgress, type Dish, type InProgress } from "../model/kitchen.ts"
import { stepDurations, timerId, timerState, type SessionEvent } from "../model/session.ts"
import { useWakeLock } from "../useWakeLock.ts"
import { useUsedFromPantry } from "../useUsedFromPantry.ts"

export interface CookingProps {
  readonly recipe: RecipeRecord
  /** The text on screen, in the language being cooked in, at the Recipe's own servings. */
  readonly content: RecipeContent
  /** What is being cooked, as the screen was opened. */
  readonly dish: Dish
  /** The cooking in progress. */
  readonly cooking: InProgress
  /** Leaves the screen; the cooking goes on unless it was ended first. */
  readonly onExit: () => void
}

/** `used` is the offer to take what was cooked with out of the Pantry, `end` the question before ending. */
export type CookingSheet = "none" | "ingredients" | "chef" | "help" | "used" | "end"

/** What to do when a timer of the step ends: how to tell it is done, else what the step is. */
export const cueOf = (step: RecipeStep): string => step.doneWhen ?? step.title ?? stepWords(step)

/** A CookingSession on screen: its step, servings and timers. */
export const useCooking = ({ recipe, content, dish, cooking, onExit }: CookingProps) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cooking
  const wake = useWakeLock()
  const online = useOnline()
  const { store, bell, now, rung } = useKitchen()
  const { session } = cooking
  const [sheet, setSheet] = useState<CookingSheet>("none")
  const scaled = useMemo(() => scaleRecipe(content, session.servings), [content, session.servings])
  const at = useTicking(
    Object.values(session.timers).some((timer) => timer.state._tag === "Running" && Option.isNone(timer.finishedAt))
  )

  const act = useCallback(
    (event: SessionEvent) => {
      // A screen left open past the cooking's lifetime, or ended in another tab, takes it up again.
      if (Option.isNone(store.current())) store.dispatch({ _tag: "Opened", dish, now: now() })
      store.dispatch({ _tag: "Acted", recipeId: recipe.id, event, now: now() })
    },
    [store, dish, recipe.id, now]
  )

  const change = useCallback(
    (step: number, id: string, state: TimerState) => {
      bell.prime()
      act({ _tag: "TimerChanged", id, step, state })
    },
    [bell, act]
  )

  const go = useCallback(
    (step: number) => {
      act({ _tag: "WentTo", step })
    },
    [act]
  )

  const current = scaled.steps[session.step]
  const last = session.step >= scaled.steps.length - 1

  const pantry = useUsedFromPantry(scaled.ingredients, last)
  /** Ending, or finishing: the next Cooking Mode of this Recipe starts afresh. */
  const end = () => {
    store.dispatch({ _tag: "Ended", recipeId: recipe.id })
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
    /** Folds the screen away: timers run on, and the pill leads back. */
    fold: onExit,
    end,
    /** Ends, after asking when there is a place or a timer to lose. */
    askToEnd: () => {
      if (hasProgress(cooking)) setSheet("end")
      else end()
    },
    /** Done cooking: offers to take what was used out of the Pantry, when it can. */
    finish: () => {
      if (online && pantry.used.length > 0) setSheet("used")
      else end()
    },
    pantry,
    now,
    locale,
    wake,
    session,
    scaled,
    /** The Recipe as written, which nutrition is counted from while its translation is cooked. */
    written: recipe.content,
    current,
    last,
    at,
    sheet,
    setSheet,
    /** The step on screen announces its own timer; this speaks for the others. */
    announcement: rung
      .filter((timer) => timer.recipeId === recipe.id && timer.step !== session.step)
      .map((timer) => words.finished(timer.step + 1, new Date(timer.at)))
      .join(". "),
    change,
    startTimer,
    go,
    scale: (value: number) => {
      act({ _tag: "Scaled", servings: Servings.make(value) })
    },
    check: (ingredient: number, on: boolean) => {
      act({ _tag: "Checked", ingredient, on })
    },
    dismiss: (id: string) => {
      act({ _tag: "Dismissed", id })
    },
    /** Timers running or rung that the step on screen does not show. */
    others: Object.values(session.timers).filter(
      (timer) => timer.state._tag === "Running" && (timer.step !== session.step || Option.isSome(timer.finishedAt))
    )
  }
}

export type CookingControls = ReturnType<typeof useCooking>
