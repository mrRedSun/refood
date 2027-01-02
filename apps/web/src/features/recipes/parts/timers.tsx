import { idle, isDone, type TimerState } from "@refood/ui"
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { heldWhile, type HeldTimer, type Place } from "../../timerReports/model/places.ts"
import { pageOnScreen, usePlace, useTimerStore } from "../../timerReports/TimerReports.tsx"
import { createChime, type Chime } from "../../cooking/chime.ts"

/** What a timer is for: the words of its end, and the page it was started on. */
type About = Omit<HeldTimer, "key" | "endsAt">

interface RecipeTimer {
  readonly state: TimerState
  readonly about: About
}

type Timers = Readonly<Record<string, RecipeTimer>>

const none: Timers = {}

/**
 * The timers started from a Recipe outside Cooking Mode. They live above the screens, so one started
 * on a card keeps running, and still rings, while the Member looks at something else.
 */
interface RecipeTimers {
  readonly timers: Timers
  readonly change: (key: string, timer: RecipeTimer) => void
}

const TimersContext = createContext<RecipeTimers>({ timers: {}, change: () => undefined })

const systemNow = (): number => Date.now()

export const RecipeTimersProvider = ({
  children,
  chime = createChime,
  now = systemNow
}: {
  readonly children: ReactNode
  readonly chime?: () => Chime
  readonly now?: () => number
}) => {
  // The store is the Member's, so the timers of the one before end with it.
  const store = useTimerStore()
  const [held, setHeld] = useState({ store, timers: none })
  const timers = held.store === store ? held.timers : none
  const [source] = useState(() => `recipe-${crypto.randomUUID()}`)
  usePlace(
    source,
    useMemo(
      (): Place => ({
        _tag: "Own",
        rings: true,
        timers: Object.entries(timers).flatMap(([key, { about, state }]) => heldWhile(state, { key, ...about }))
      }),
      [timers]
    )
  )
  const [bell] = useState(chime)
  /** Timers that have rung, so each rings once. */
  const rung = useRef(new Set<string>())
  const running = Object.values(timers).some(({ state }) => state._tag === "Running")

  useEffect(
    () => () => {
      bell.close()
    },
    [bell]
  )

  useEffect(() => {
    if (!running) return
    const tick = () => {
      const time = now()
      for (const [key, { state }] of Object.entries(timers)) {
        if (isDone(state, time) && !rung.current.has(key)) {
          rung.current.add(key)
          bell.ring()
        }
      }
    }
    document.addEventListener("visibilitychange", tick)
    const interval = window.setInterval(tick, 500)
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [running, timers, bell, now])

  const change = useCallback(
    (key: string, timer: RecipeTimer) => {
      // Sound may start only from a Member's gesture, which this is.
      bell.prime()
      if (timer.state._tag !== "Running") rung.current.delete(key)
      setHeld((all) => ({ store, timers: { ...(all.store === store ? all.timers : none), [key]: timer } }))
    },
    [bell, store]
  )

  const value = useMemo(() => ({ timers, change }), [timers, change])
  return <TimersContext value={value}>{children}</TimersContext>
}

/** The timer under `key`, idle at `seconds` until started, and what to say when it ends. */
export const useRecipeTimer = (key: string, seconds: number, words: Omit<About, "path">) => {
  const { timers, change } = use(TimersContext)
  return {
    state: timers[key]?.state ?? idle(seconds * 1000),
    change: (state: TimerState) => {
      change(key, { state, about: { ...words, path: pageOnScreen() } })
    }
  }
}

/** The first running timer whose key starts with `prefix`, for a dock that shows it. */
export const useRunningTimer = (prefix: string) => {
  const { timers, change } = use(TimersContext)
  const found = Object.entries(timers).find(([key, { state }]) => key.startsWith(prefix) && state._tag === "Running")
  if (found === undefined) return undefined
  const [key, { about, state }] = found
  return {
    /** What follows the prefix, such as the step's position. */
    rest: key.slice(prefix.length),
    state,
    change: (next: TimerState) => {
      change(key, { state: next, about })
    }
  }
}
