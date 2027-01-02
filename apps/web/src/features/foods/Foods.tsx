import {
  type CorrectedFood,
  type FoodKey,
  type FoodLookup,
  referenceFoods,
  withCorrections,
  withEstimates
} from "@refood/domain"
import { useRouterState } from "@tanstack/react-router"
import { Exit } from "effect"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { calls } from "../../api/WebApi.ts"
import { useRun } from "../../api/Run.tsx"

interface KnownFoods {
  readonly foods: FoodLookup
  /** The Household's own figures for a food, by its key. */
  readonly corrections: ReadonlyMap<FoodKey, CorrectedFood>
  /** Reads the corrections again, after one was changed here. */
  readonly reload: () => void
  /** Whether a Member can correct figures here: only inside the signed-in app. */
  readonly correctable: boolean
}

const Foods = createContext<KnownFoods>({
  foods: referenceFoods,
  corrections: new Map(),
  reload: () => undefined,
  correctable: false
})

/**
 * The foods every total on screen is counted with: the Household's corrections, then the reference
 * list, and the estimates beside it.
 */
export const useFoods = (): FoodLookup => useContext(Foods).foods

/** The Household's own figures for foods, and a way to read them again. */
export const useFoodCorrections = () => {
  const { corrections, reload, correctable } = useContext(Foods)
  return { corrections, reload, correctable }
}

/** Estimates are made in the background, so a change of screen reads them again, this often at most. */
const freshForMs = 60_000

/**
 * Reads the estimates and the corrections as the app opens and on a change of screen. A read that
 * fails keeps what was there: totals then say what they could not count, as they do before a food
 * is estimated.
 */
export const FoodsProvider = ({ children }: { readonly children: ReactNode }) => {
  const run = useRun()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [estimated, setEstimated] = useState<FoodLookup>(() => referenceFoods)
  const [corrected, setCorrected] = useState<readonly CorrectedFood[]>([])
  const readAt = useRef(Number.NEGATIVE_INFINITY)

  const readCorrections = useCallback(() => {
    void run(calls.foodCorrections).then((exit) => {
      if (Exit.isSuccess(exit)) setCorrected(exit.value)
    })
  }, [run])

  useEffect(() => {
    if (performance.now() - readAt.current < freshForMs) return
    readAt.current = performance.now()
    void run(calls.foodEstimates).then((exit) => {
      if (Exit.isSuccess(exit)) setEstimated(() => withEstimates(referenceFoods, exit.value))
    })
    readCorrections()
  }, [run, pathname, readCorrections])

  const known = useMemo<KnownFoods>(
    () => ({
      foods: withCorrections(referenceFoods, estimated, corrected),
      corrections: new Map(corrected.map((food) => [food.key, food])),
      reload: readCorrections,
      correctable: true
    }),
    [estimated, corrected, readCorrections]
  )

  return <Foods.Provider value={known}>{children}</Foods.Provider>
}
