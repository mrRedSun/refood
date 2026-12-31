import type { AgentCheckpointId } from "@refood/domain"
import { useCallback } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useUndo } from "./useUndo.ts"

/** Says what a write did, with one tap to undo it. `after` reloads what was on screen. */
export const useChangeNotice = () => {
  const { t } = useI18n()
  const { notify } = useNotices()
  const undo = useUndo()
  return useCallback(
    (message: string, checkpointId: AgentCheckpointId, after: () => void) => {
      notify(message, {
        label: t.undo.action,
        onAction: () => {
          void undo(checkpointId, () => undefined).then((state) => {
            if (state._tag === "Undone") notify(t.undo.done)
            else if (state._tag === "Failed") notify(t.undo.failed[state.reason])
            after()
          })
        }
      })
    },
    [t, notify, undo]
  )
}
