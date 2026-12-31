import type { Effect } from "effect"
import { useCallback, useEffect, useRef } from "react"
import { outcomeOf, type Outcome } from "./remote.ts"
import { useRun, type AppServices } from "./Run.tsx"

/**
 * Runs writes and streams from event handlers. Everything still running when the view goes away is
 * interrupted, and answers `Interrupted`.
 */
export const useCall = () => {
  const run = useRun()
  const running = useRef(new Set<AbortController>())

  useEffect(() => {
    const controllers = running.current
    return () => {
      for (const controller of controllers) controller.abort()
      controllers.clear()
    }
  }, [])

  return useCallback(
    <A, E>(effect: Effect.Effect<A, E, AppServices>, controller = new AbortController()): Promise<Outcome<A, E>> => {
      running.current.add(controller)
      return run(effect, { signal: controller.signal }).then((exit) => {
        running.current.delete(controller)
        return controller.signal.aborted ? { _tag: "Interrupted" } : outcomeOf(exit)
      })
    },
    [run]
  )
}
