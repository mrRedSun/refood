import type { Effect } from "effect"
import { useCallback, useEffect, useReducer, useState } from "react"
import { loading, outcomeOf, remoteReducer, type Remote, type UnexpectedFailure } from "./remote.ts"
import { useRun, type AppServices } from "./Run.tsx"

export interface RemoteHandle<A, E> {
  readonly state: Remote<A, E | UnexpectedFailure>
  /** Runs the query again, for a Try again button or after a change elsewhere. */
  readonly reload: () => void
  /** Shows a value the view already has, such as what a create call answered, without asking again. */
  readonly replace: (value: A) => void
}

/**
 * Runs `query` when the view mounts and on `reload`, interrupting a run the view no longer needs. Pass
 * a stable Effect (a module-level value such as `calls.me`), since a new one starts a new run.
 */
export const useRemote = <A, E>(
  query: Effect.Effect<A, E, AppServices>,
  /** A value shown before, to draw at once while the query reads it again. */
  shown?: A
): RemoteHandle<A, E> => {
  const run = useRun()
  const [state, dispatch] = useReducer(
    remoteReducer<A, E | UnexpectedFailure>,
    shown === undefined ? loading : { _tag: "Ready", value: shown }
  )
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void run(query, { signal: controller.signal }).then((exit) => {
      if (controller.signal.aborted) return
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          dispatch({ _tag: "Succeeded", value: outcome.value })
          return
        case "Err":
          dispatch({ _tag: "Failed", error: outcome.error })
          return
        case "Interrupted":
          return
      }
    })
    return () => {
      controller.abort()
    }
  }, [run, query, attempt])

  const reload = useCallback(() => {
    dispatch({ _tag: "Started" })
    setAttempt((current) => current + 1)
  }, [])
  const replace = useCallback((value: A) => {
    dispatch({ _tag: "Succeeded", value })
  }, [])

  return { state, reload, replace }
}
