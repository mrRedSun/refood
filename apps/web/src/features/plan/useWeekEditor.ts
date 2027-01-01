import type { AgentCheckpointId, MealSlot, SlotWrite } from "@refood/domain"
import type { Effect } from "effect"
import { useState } from "react"
import type { CopyError, SlotError, Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import type { Target } from "./SlotSheet.tsx"
import { addWeeks } from "./week.ts"

export interface BatchControl {
  readonly open: boolean
  readonly setOpen: (open: boolean) => void
}

/** Changes to one week's meals, each with its Undo, and the dialog that is open for one. */
export const useWeekEditor = (week: Week, reload: () => void, batch: BatchControl) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const [target, setTarget] = useState<Target | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  const write = <A extends { readonly checkpointId: AgentCheckpointId }>(
    call: (api: WebApiShape) => Effect.Effect<A, SlotError | CopyError>,
    done: (value: A) => string
  ) => {
    setSaving(true)
    void run(withApi(call)).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        setTarget(undefined)
        batch.setOpen(false)
        changed(done(outcome.value), outcome.value.checkpointId, reload)
      } else if (outcome._tag === "Err" && outcome.error._tag === "RevisionConflict") {
        setTarget(undefined)
        notify(t.plan.conflict)
      } else {
        const tag = outcome._tag === "Err" ? outcome.error._tag : undefined
        notify(
          tag === "PlanNotFound"
            ? t.plan.nothingLastWeek
            : tag === "WeekNotEmpty"
              ? t.plan.weekNotEmpty
              : t.plan.saveFailed
        )
      }
      reload()
    })
  }

  return {
    target,
    setTarget,
    batching: batch.open,
    setBatching: batch.setOpen,
    saving,
    save: (slotWrite: SlotWrite) => {
      write(
        (api) => api.putSlots(week, slotWrite),
        () => t.plan.saved
      )
    },
    clear: (slot: MealSlot) => {
      write(
        (api) => api.removeSlot(week, slot.id, slot.version),
        () => t.plan.cleared
      )
    },
    copyLastWeek: () => {
      write(
        (api) => api.copyWeek(addWeeks(week, -1), week),
        ({ skipped }) => (skipped.length === 0 ? t.plan.copied : t.plan.copiedSkipping(skipped.length))
      )
    }
  }
}

export type WeekEditor = ReturnType<typeof useWeekEditor>
