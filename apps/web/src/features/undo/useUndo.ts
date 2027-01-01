import type { AgentCheckpointId } from "@refood/domain"
import { useCallback } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { usePantryStore } from "../pantry/PantryStore.tsx"
import { useShoppingStore } from "../plan/ShoppingListStore.tsx"
import { undoStateOf, type UndoState } from "./undo.ts"

/** Undoes a checkpoint, reporting each state the button should show. */
export const useUndo = () => {
  const run = useRun()
  // An Undo may have taken the ShoppingList or the Pantry back.
  const { refreshIfRead } = useShoppingStore()
  const { settle, refreshIfRead: refreshPantry } = usePantryStore()
  return useCallback(
    async (checkpointId: AgentCheckpointId, report: (state: UndoState) => void): Promise<UndoState> => {
      report({ _tag: "Pending" })
      // Taps still on their way would be written over what the Undo restores.
      await settle()
      const state = undoStateOf(outcomeOf(await run(withApi((api) => api.undo(checkpointId)))))
      report(state)
      if (state._tag === "Undone") {
        refreshIfRead()
        refreshPantry()
      }
      return state
    },
    [run, refreshIfRead, refreshPantry, settle]
  )
}
