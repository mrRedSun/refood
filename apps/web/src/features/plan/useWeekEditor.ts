import type { AgentCheckpointId, MealSlot, SlotWrite } from "@refood/domain"
import type { Effect } from "effect"
import { useState } from "react"
import type { SlotError, Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import type { Target } from "./SlotSheet.tsx"

export interface BatchControl {
  readonly open: boolean
  readonly setOpen: (open: boolean) => void
}

/** Changes to one week's meals, each with its Undo, and the dialog that is open for one. */
export const useWeekEditor = (week: Week, reload: () => void, batch?: BatchControl) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const [target, setTarget] = useState<Target | undefined>(undefined)
  const [ownBatching, setOwnBatching] = useState(false)
  const [saving, setSaving] = useState(false)
  const batching = batch?.open ?? ownBatching
  const setBatching = batch?.setOpen ?? setOwnBatching

  const write = (
    call: (api: WebApiShape) => Effect.Effect<{ readonly checkpointId: AgentCheckpointId }, SlotError>,
    message: string
  ) => {
    setSaving(true)
    void run(withApi(call)).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        setTarget(undefined)
        setBatching(false)
        changed(message, outcome.value.checkpointId, reload)
      } else if (outcome._tag === "Err" && outcome.error._tag === "RevisionConflict") {
        setTarget(undefined)
        notify(t.plan.conflict)
      } else {
        notify(t.plan.saveFailed)
      }
      reload()
    })
  }

  return {
    target,
    setTarget,
    batching,
    setBatching: (open: boolean) => {
      setBatching(open)
    },
    saving,
    save: (slotWrite: SlotWrite) => {
      write((api) => api.putSlots(week, slotWrite), t.plan.saved)
    },
    clear: (slot: MealSlot) => {
      write((api) => api.removeSlot(week, slot.id, slot.version), t.plan.cleared)
    }
  }
}

export type WeekEditor = ReturnType<typeof useWeekEditor>
