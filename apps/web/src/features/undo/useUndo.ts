import type { AgentCheckpointId } from "@refood/domain"
import { useCallback } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { undoStateOf, type UndoState } from "./undo.ts"

/** Undoes a checkpoint, reporting each state the button should show. */
export const useUndo = () => {
  const run = useRun()
  return useCallback(
    async (checkpointId: AgentCheckpointId, report: (state: UndoState) => void): Promise<UndoState> => {
      report({ _tag: "Pending" })
      const state = undoStateOf(outcomeOf(await run(withApi((api) => api.undo(checkpointId)))))
      report(state)
      return state
    },
    [run]
  )
}
