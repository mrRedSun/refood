import { useEffect, useReducer } from "react"
import { useCall } from "../../../api/useCall.ts"
import { recipeCalls } from "../api/RecipeApi.ts"
import { importReducer, type ImportState } from "../model/importing.ts"

/** One import from `initial`, listening to its job for as long as it is being followed. */
export const useImport = (initial: ImportState) => {
  const call = useCall()
  const [state, dispatch] = useReducer(importReducer, initial)
  const following = state._tag === "Following" ? state.jobId : undefined
  const round = state._tag === "Following" ? state.round : undefined

  useEffect(() => {
    if (following === undefined) return
    const controller = new AbortController()
    const follow = recipeCalls.followImport(following, (progress) => {
      dispatch({ _tag: "Progressed", progress })
    })
    void call(follow, controller).then((outcome) => {
      if (outcome._tag === "Err") dispatch({ _tag: "Lost", failure: outcome.error })
    })
    // Leaving the view stops watching; the job goes on and can be resumed.
    return () => {
      controller.abort()
    }
  }, [following, round, call])

  return [state, dispatch] as const
}
