import { idle, isDone, type TimerState } from "@refood/ui"
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createChime, type Chime } from "../../cooking/chime.ts"

/**
 * The timers started from a Recipe outside Cooking Mode. They live above the screens, so one started
 * on a card keeps running, and still rings, while the Member looks at something else.
 */
interface RecipeTimers {
  readonly timers: Readonly<Record<string, TimerState>>
  readonly change: (key: string, state: TimerState) => void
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
  const [timers, setTimers] = useState<Readonly<Record<string, TimerState>>>({})
  const [bell] = useState(chime)
  /** Timers that have rung, so each rings once. */
  const rung = useRef(new Set<string>())
  const running = Object.values(timers).some((state) => state._tag === "Running")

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
      for (const [key, state] of Object.entries(timers)) {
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
    (key: string, state: TimerState) => {
      // Sound may start only from a Member's gesture, which this is.
      bell.prime()
      if (state._tag !== "Running") rung.current.delete(key)
      setTimers((all) => ({ ...all, [key]: state }))
    },
    [bell]
  )

  const value = useMemo(() => ({ timers, change }), [timers, change])
  return <TimersContext value={value}>{children}</TimersContext>
}

/** The timer under `key`, idle at `seconds` until started. */
export const useRecipeTimer = (key: string, seconds: number) => {
  const { timers, change } = use(TimersContext)
  return {
    state: timers[key] ?? idle(seconds * 1000),
    change: (state: TimerState) => {
      change(key, state)
    }
  }
}

/** The first running timer whose key starts with `prefix`, for a dock that shows it. */
export const useRunningTimer = (prefix: string) => {
  const { timers, change } = use(TimersContext)
  const found = Object.entries(timers).find(([key, state]) => key.startsWith(prefix) && state._tag === "Running")
  if (found === undefined) return undefined
  const [key, state] = found
  return {
    /** What follows the prefix, such as the step's position. */
    rest: key.slice(prefix.length),
    state,
    change: (next: TimerState) => {
      change(key, next)
    }
  }
}
