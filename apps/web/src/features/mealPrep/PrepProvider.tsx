// The MealPrep being cooked, above every screen, so that its timers ring wherever the Member is. It
// rings through the kitchen's one bell and counts by its one clock.
import type { MealPrepView, MemberId } from "@refood/domain"
import { Option } from "effect"
import { createContext, use, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { useRun } from "../../api/Run.tsx"
import { useKitchen } from "../cooking/Kitchen.tsx"
import type { Place } from "../timerReports/model/places.ts"
import { usePlace } from "../timerReports/TimerReports.tsx"
import { cookingNow, ringing, type Heard } from "./model/clocks.ts"
import { shown, type Following } from "./model/following.ts"
import { heldByServer, heldInSteps } from "./model/held.ts"
import { createPrepStore, type PrepState, type PrepStore } from "./prepStore.ts"

const PrepContext = createContext<PrepStore | undefined>(undefined)

const tickMs = 250
const nothingHeld: Place = { _tag: "Own", timers: [], rings: false }

const counts = ({ following, timers }: PrepState): boolean =>
  Object.values(timers).some(({ state, finishedAt }) => state._tag === "Running" && Option.isNone(finishedAt)) ||
  (following._tag === "Cooking" &&
    shown(following).mealPrep.progress.timers.some(({ state }) => state._tag === "Running"))

/** What runs in the MealPrep on this device. Not known while it is still being read. */
const placesOf = ({ following, timers }: PrepState) => {
  switch (following._tag) {
    case "Cooking": {
      const { mealPrep } = shown(following)
      return { inSteps: heldInSteps(mealPrep, timers), byServer: heldByServer(mealPrep) }
    }
    case "None":
      return { inSteps: nothingHeld, byServer: nothingHeld }
    case "Opening":
    case "Failed":
      return { inSteps: undefined, byServer: undefined }
  }
}

export const PrepProvider = ({ member, children }: { readonly member: MemberId; readonly children: ReactNode }) => {
  const run = useRun()
  const { bell, now } = useKitchen()
  const [store] = useState(() => createPrepStore(member, now, run))
  const state = useSyncExternalStore(store.subscribe, store.current)
  const counting = counts(state)
  const places = useMemo(() => placesOf(state), [state])
  usePlace("prep", places.inSteps)
  usePlace("meal-prep", places.byServer)
  const following = state.following._tag === "Cooking"
  const heard = useRef<Option.Option<Heard>>(Option.none())

  useEffect(() => store.start(), [store])

  // Sound may start only after a tap or a key, which on a restored page has not happened yet.
  useEffect(() => {
    if (!following) return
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
  }, [following, bell])

  useEffect(() => {
    if (!following) {
      heard.current = Option.none()
      return
    }
    const tick = () => {
      const { following: followed } = store.current()
      if (followed._tag !== "Cooking") return
      const time = now()
      const cooking = cookingNow(shown(followed).mealPrep, time)
      // What had ended before the MealPrep was opened here is shown, and does not ring late.
      const before = Option.getOrElse(heard.current, () => ringing(cooking, new Set(), time).heard)
      const next = ringing(cooking, before, time)
      heard.current = Option.some(next.heard)
      const inStep = store.tick()
      if (inStep || next.rung.length > 0) bell.ring()
    }
    tick()
    // A hidden page slows or stops its timers, so look again the moment it is shown.
    document.addEventListener("visibilitychange", tick)
    const interval = counting ? window.setInterval(tick, tickMs) : undefined
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [store, following, counting, now, bell])

  return <PrepContext value={store}>{children}</PrepContext>
}

export const usePrepStore = (): PrepStore => {
  const store = use(PrepContext)
  if (store === undefined) throw new Error("A MealPrep is cooked inside a PrepProvider.")
  return store
}

export const usePrepState = (): PrepState => {
  const store = usePrepStore()
  return useSyncExternalStore(store.subscribe, store.current)
}

/** What of `following` is on screen: the view with everything done here. */
export const useShown = (following: Following<unknown>): Option.Option<MealPrepView> =>
  useMemo(() => (following._tag === "Cooking" ? Option.some(shown(following)) : Option.none()), [following])
