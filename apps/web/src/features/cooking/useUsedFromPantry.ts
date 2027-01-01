import { type PantryItem, type RecipeContent, usedInCooking } from "@refood/domain"
import { useCallback, useEffect, useMemo, useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { calls } from "../../api/WebApi.ts"

/**
 * What cooking these ingredients may have used up. The Pantry is read when the cook is near the end,
 * so that finishing waits for nothing; while it cannot be read, nothing is offered.
 */
export const useUsedFromPantry = (ingredients: RecipeContent["ingredients"], near: boolean) => {
  const run = useRun()
  const [items, setItems] = useState<readonly PantryItem[]>([])
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!near) return
    const controller = new AbortController()
    void run(calls.pantry, { signal: controller.signal }).then((exit) => {
      const outcome = outcomeOf(exit)
      if (!controller.signal.aborted && outcome._tag === "Ok") setItems(outcome.value)
    })
    return () => {
      controller.abort()
    }
  }, [run, near, attempt])
  const reload = useCallback(() => {
    setAttempt((current) => current + 1)
  }, [])
  const used = useMemo(() => usedInCooking(ingredients, items), [ingredients, items])
  return { used, reload }
}
