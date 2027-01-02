// The cooking in progress and its one clock, above every screen, so that timers ring wherever the
// Member is. The cooking screen and the pill both read it from here.
import type { MemberId, RecipeId } from "@refood/domain"
import { Option } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react"
import { usePlace } from "../timerReports/TimerReports.tsx"
import { createChime, type Chime } from "./chime.ts"
import { createKitchenStore, type KitchenStore } from "./kitchenStore.ts"
import { heldByCooking } from "./model/held.ts"
import { expired, type InProgress } from "./model/kitchen.ts"
import { newlyDone } from "./model/session.ts"

/** A timer that ran out at the last ring, for the live regions to say. */
export interface Rung {
  readonly recipeId: RecipeId
  readonly step: number
  readonly at: number
}

interface Kitchen {
  readonly store: KitchenStore
  readonly bell: Chime
  readonly now: () => number
  readonly rung: readonly Rung[]
}

const KitchenContext = createContext<Kitchen | undefined>(undefined)

const systemNow = (): number => Date.now()
const tickMs = 250

const isCounting = (cooking: Option.Option<InProgress>): boolean =>
  Option.isSome(cooking) &&
  Object.values(cooking.value.session.timers).some(
    (timer) => timer.state._tag === "Running" && Option.isNone(timer.finishedAt)
  )

export const KitchenProvider = ({
  member,
  children,
  chime = createChime,
  now = systemNow
}: {
  readonly member: MemberId
  readonly children: ReactNode
  /** Tests pass a fake bell and clock. */
  readonly chime?: () => Chime
  readonly now?: () => number
}) => {
  const [store] = useState(() => createKitchenStore(member, now))
  const [bell] = useState(chime)
  const [rung, setRung] = useState<readonly Rung[]>([])
  const underway = useSyncExternalStore(store.subscribe, store.current)
  const counting = isCounting(underway)
  usePlace(
    "cooking",
    useMemo(() => heldByCooking(underway), [underway])
  )

  useEffect(
    () => () => {
      bell.close()
    },
    [bell]
  )
  useEffect(() => store.follow(), [store])

  // A restored timer must still ring, and a browser lets sound start only after a tap or a key.
  const [restoredCounting] = useState(() => isCounting(store.current()))
  useEffect(() => {
    if (!restoredCounting) return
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
  }, [restoredCounting, bell])

  useEffect(() => {
    const tick = () => {
      const cooking = store.current()
      if (Option.isNone(cooking)) return
      const time = now()
      const done = newlyDone(cooking.value.session, time)
      if (done.length === 0 && !expired(cooking.value, time)) return
      store.dispatch({ _tag: "Ticked", now: time })
      if (done.length === 0 || Option.isNone(store.current())) return
      bell.ring()
      const { recipeId } = cooking.value.dish
      setRung(done.map(({ step, state }) => ({ recipeId, step, at: state._tag === "Running" ? state.endsAt : time })))
    }
    // A hidden page slows or stops its timers, so look again the moment it is shown.
    document.addEventListener("visibilitychange", tick)
    const interval = counting ? window.setInterval(tick, tickMs) : undefined
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [store, counting, now, bell])

  const value = useMemo(() => ({ store, bell, now, rung }), [store, bell, now, rung])
  return <KitchenContext value={value}>{children}</KitchenContext>
}

export const useKitchen = (): Kitchen => {
  const kitchen = use(KitchenContext)
  if (kitchen === undefined) throw new Error("Cooking is drawn inside a KitchenProvider.")
  return kitchen
}

const never = () => () => undefined
const nothing = (): Option.Option<InProgress> => Option.none()

/** The cooking in progress. None outside the signed-in app. */
export const useCooked = (): Option.Option<InProgress> => {
  const store = use(KitchenContext)?.store
  return useSyncExternalStore(store?.subscribe ?? never, store?.current ?? nothing)
}

/** A Recipe left in the middle of cooking, and the way to forget where it was. */
export const useUnderway = (recipeId: RecipeId): Option.Option<{ readonly startOver: () => void }> => {
  const store = use(KitchenContext)?.store
  const cooking = useCooked()
  return Option.isSome(cooking) && cooking.value.dish.recipeId === recipeId && store !== undefined
    ? Option.some({
        startOver: () => {
          store.dispatch({ _tag: "Ended", recipeId })
        }
      })
    : Option.none()
}

/** The time, drawn again several times a second while something counts down. */
export const useTicking = (ticking: boolean): number => {
  const { now } = useKitchen()
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!ticking) return () => undefined
      document.addEventListener("visibilitychange", changed)
      const interval = window.setInterval(changed, tickMs)
      return () => {
        document.removeEventListener("visibilitychange", changed)
        window.clearInterval(interval)
      }
    },
    [ticking]
  )
  // In whole ticks, so that React reads the same time twice in one drawing.
  return useSyncExternalStore(subscribe, () => Math.ceil(now() / tickMs) * tickMs)
}
