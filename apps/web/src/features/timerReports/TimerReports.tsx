import type { MemberId } from "@refood/domain"
import { createContext, use, useEffect, useState, type ReactNode } from "react"
import { useRun } from "../../api/Run.tsx"
import { useMember } from "../../session/Session.tsx"
import type { Place } from "./model/places.ts"
import { reportMemory } from "./remembered.ts"
import { startReporter } from "./reporter.ts"
import { createTimerStore, type TimerStore } from "./store.ts"

/** Outside the app, as in the test of one screen, a store that nobody reads. */
const TimerStoreContext = createContext<TimerStore>(createTimerStore())

/** Holds the timers of the signed-in Member. Another Member on the same page starts with none. */
export const TimerReportsProvider = ({ children }: { readonly children: ReactNode }) => {
  const member = useMember()?.id
  const [held, setHeld] = useState(() => ({ member, store: createTimerStore() }))
  if (member !== undefined && held.member !== member) {
    setHeld({ member, store: held.member === undefined ? held.store : createTimerStore() })
  }
  return <TimerStoreContext value={held.store}>{children}</TimerStoreContext>
}

export const useTimerStore = (): TimerStore => use(TimerStoreContext)

/** Says what runs in one place. `undefined` while the place does not know yet. */
export const usePlace = (source: string, place: Place | undefined): void => {
  const store = useTimerStore()
  useEffect(() => {
    if (place !== undefined) store.put(source, place)
  }, [store, source, place])
}

/** Keeps the server told of this Member's timers while `on`. */
export const useTimerReporter = (member: MemberId, on: boolean): void => {
  const store = useTimerStore()
  const run = useRun()
  useEffect(
    () => (on ? startReporter({ store, memory: reportMemory(member), run }) : undefined),
    [on, store, member, run]
  )
}

/** The page on screen, for a timer started on it. */
export const pageOnScreen = (): string => `${window.location.pathname}${window.location.search}`
