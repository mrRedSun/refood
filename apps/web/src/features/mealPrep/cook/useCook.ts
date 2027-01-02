import { type MealPrepView, PrepEvent, type PrepStep, type PrepTimer } from "@refood/domain"
import { idle, isDone, pause, start } from "@refood/ui"
import { Option } from "effect"
import { useEffect, useRef, useState } from "react"
import { useNotices } from "../../../app/Notices.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useKitchen, useTicking } from "../../cooking/Kitchen.tsx"
import { cookingKey } from "../../cooking/model/keys.ts"
import { timerId } from "../../cooking/model/session.ts"
import { focusOf } from "../../cooking/views/focusOf.ts"
import { ahead, cookingNow, hasRung, waitingFor } from "../model/clocks.ts"
import { advancing, passingBy, previousStep, startsLater, startsTimer, stepAfter } from "../model/following.ts"
import { usePrepTimers } from "./usePrepTimers.tsx"
import { usePrepState, usePrepStore } from "../PrepProvider.tsx"

export type CookSheet = { readonly _tag: "None" } | { readonly _tag: "Steps" } | { readonly _tag: "Chef" }

const none = { _tag: "None" } as const

/** What the big buttons do now. */
export type Going =
  /** Another step is looked at: back to the one at hand. */
  | { readonly _tag: "Return"; readonly step: number; readonly later: Option.Option<PrepTimer> }
  /** Everything is cooked. */
  | { readonly _tag: "PutAway"; readonly later: Option.Option<PrepTimer> }
  | { readonly _tag: "Done"; readonly next: Option.Option<string> }
  /** The step has a timer: start it, or go on without. */
  | { readonly _tag: "Start"; readonly timer: PrepTimer }

/** Cooking a MealPrep, for every size of the screen: the step shown, the clocks, and what can be done. */
export const useCook = (view: MealPrepView, onStore: () => void) => {
  const { t } = useI18n()
  const store = usePrepStore()
  const { bell, now } = useKitchen()
  const { notify } = useNotices()
  const { following, refusals, timers } = usePrepState()
  const [sheet, setSheet] = useState<CookSheet>(none)
  const [looking, setLooking] = useState<Option.Option<number>>(Option.none())
  const { content, progress } = view.mealPrep
  const at = useTicking(progress.timers.some(({ state }) => state._tag === "Running"))

  const last = content.steps.length - 1
  const atHand = Option.getOrElse(view.nextStep, () => last)
  const elsewhere = Option.filter(looking, (step) => step !== atHand && step <= last)
  const index = Option.getOrElse(elsewhere, () => atHand)

  const cooking = cookingNow(view.mealPrep, at)
  const calm = cooking.filter((entry) => !hasRung(entry, at))
  const previous = previousStep(view)
  const timerView = usePrepTimers({ view, cooking, did: store.did, prime: bell.prime })

  const going = (step: PrepStep): Going => {
    const later = Option.filter(Option.fromUndefinedOr(step.timer), () => startsLater(view, index))
    if (Option.isSome(elsewhere)) return { _tag: "Return", step: atHand, later }
    if (Option.isNone(view.nextStep)) return { _tag: "PutAway", later }
    if (step.timer !== undefined && startsTimer(view, index)) return { _tag: "Start", timer: step.timer }
    const next = Option.flatMap(stepAfter(view, index), (after) => Option.fromUndefinedOr(content.steps[after]?.title))
    return { _tag: "Done", next }
  }

  /** The step is done as `events` say, and the cooking goes on to the next one. */
  const goOn = (events: readonly PrepEvent[]) => {
    store.did(...events)
    for (const timer of Object.values(timers)) if (timer.step === index) store.dismiss(timer.id)
    if (Option.isNone(stepAfter(view, index))) onStore()
  }
  const advance = () => {
    bell.prime()
    if (Option.isSome(elsewhere)) {
      setLooking(Option.none())
      return
    }
    if (Option.isNone(view.nextStep)) {
      onStore()
      return
    }
    goOn(advancing(view, index))
  }
  const canGoBack = Option.isNone(elsewhere) && Option.isSome(previous)
  const back = () => {
    if (Option.isNone(elsewhere) && Option.isSome(previous)) {
      store.did(PrepEvent.cases.StepReopened.make({ step: previous.value }))
    }
  }

  /** The timer inside an action, which rings on this device only. */
  const actionTimer = (action: number, seconds: number) => {
    const id = timerId(index, action)
    return {
      value: timers[id]?.state ?? idle(seconds * 1000),
      change: (state: Parameters<typeof store.timer>[2]) => {
        bell.prime()
        store.timer(id, index, state)
      }
    }
  }
  const pressActionTimer = () => {
    const action = content.steps[index]?.actions.findIndex(({ timerSeconds }) => timerSeconds !== undefined) ?? -1
    const seconds = content.steps[index]?.actions[action]?.timerSeconds
    if (seconds === undefined) return
    const { change, value } = actionTimer(action, seconds)
    if (isDone(value, now())) return
    change(value._tag === "Running" ? pause(value, now()) : start(value, now()))
  }

  // The keys act on the newest drawing without listening anew each time.
  const press = useRef({ advance, back, timer: pressActionTimer })
  useEffect(() => {
    press.current = { advance, back, timer: pressActionTimer }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = cookingKey({
        key: event.key,
        modified: event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat,
        focus: focusOf(event.target)
      })
      if (key === "none") return
      event.preventDefault()
      if (key === "next") press.current.advance()
      else if (key === "previous") press.current.back()
      else press.current.timer()
    }
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
    }
  }, [])

  const refused = useRef(refusals)
  useEffect(() => {
    if (refusals === refused.current) return
    refused.current = refusals
    notify(t.mealPrep.refused)
  }, [refusals, notify, t])

  return {
    view,
    content,
    dishes: content.dishes,
    index,
    atHand,
    /** Every step is done. */
    cooked: Option.isNone(view.nextStep),
    isDone: (step: number) => progress.done.includes(step),
    cooking,
    calm,
    rung: cooking.filter((entry) => hasRung(entry, at)),
    ahead: ahead(view.mealPrep, at),
    waiting: (step: PrepStep) => waitingFor(step, cooking, at),
    unsaved: following._tag === "Cooking" && following.unsaved,
    going,
    advance,
    /** Goes on without the step's timer. */
    passBy: () => {
      goOn(passingBy(index))
    },
    /** Starts the timer of a step done before, and comes back to the one at hand. */
    startLater: () => {
      bell.prime()
      store.did(PrepEvent.cases.TimerStarted.make({ step: index }))
      setLooking(Option.none())
    },
    canGoBack,
    back,
    timers: timerView,
    actionTimer,
    sheet,
    setSheet,
    close: () => {
      setSheet(none)
    },
    look: (step: number) => {
      setLooking(Option.some(step))
      setSheet(none)
    }
  }
}

export type Cook = ReturnType<typeof useCook>
