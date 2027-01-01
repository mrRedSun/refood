import { type FoodLookup, referenceFoods, withEstimates } from "@refood/domain"
import { useRouterState } from "@tanstack/react-router"
import { Exit } from "effect"
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { calls } from "../../api/WebApi.ts"
import { useRun } from "../../api/Run.tsx"

const Foods = createContext<FoodLookup>(referenceFoods)

/** The foods every total on screen is counted with: the reference list, and the estimates beside it. */
export const useFoods = (): FoodLookup => useContext(Foods)

/** Estimates are made in the background, so a change of screen reads them again, this often at most. */
const freshForMs = 60_000

/**
 * Reads the estimates as the app opens and on a change of screen. A read that fails keeps what was
 * there: totals then say what they could not count, as they do before a food is estimated.
 */
export const FoodsProvider = ({ children }: { readonly children: ReactNode }) => {
  const run = useRun()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [foods, setFoods] = useState<FoodLookup>(() => referenceFoods)
  const readAt = useRef(Number.NEGATIVE_INFINITY)

  useEffect(() => {
    if (performance.now() - readAt.current < freshForMs) return
    readAt.current = performance.now()
    void run(calls.foodEstimates).then((exit) => {
      if (Exit.isSuccess(exit)) setFoods(() => withEstimates(referenceFoods, exit.value))
    })
  }, [run, pathname])

  return <Foods.Provider value={foods}>{children}</Foods.Provider>
}
