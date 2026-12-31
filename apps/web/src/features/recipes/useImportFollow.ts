import { useEffect, type Dispatch } from "react"
import { useCall } from "../../api/useCall.ts"
import { recipeCalls } from "./api/RecipeApi.ts"
import type { ImportEvent, ImportState } from "./model/importing.ts"

/**
 * Listens to the import job `state` is following, and reports into its reducer. Leaving the view
 * stops watching; the job goes on and can be followed again.
 */
export const useImportFollow = (state: ImportState, dispatch: Dispatch<ImportEvent>) => {
  const call = useCall()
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
    return () => {
      controller.abort()
    }
  }, [following, round, call, dispatch])
}
