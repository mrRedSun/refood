import type { AgentCheckpointId, MealSlot, SlotProgressWrite, SlotWrite } from "@refood/domain"
import type { Effect } from "effect"
import { useState } from "react"
import type { CopyError, MarkError, SlotError, Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { usePantryStore } from "../pantry/PantryStore.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import type { Target } from "./SlotSheet.tsx"
import { addWeeks } from "./model/week.ts"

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
  const { refreshIfRead } = usePantryStore()
  const [target, setTarget] = useState<Target | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  const write = <A extends { readonly checkpointId: AgentCheckpointId }>(
    call: (api: WebApiShape) => Effect.Effect<A, SlotError | CopyError | MarkError>,
    done: (value: A) => string,
    /** Reads again what the write changed, after it and after its Undo. */
    again: () => void = reload
  ) => {
    setSaving(true)
    void run(withApi(call)).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        setTarget(undefined)
        batch.setOpen(false)
        changed(done(outcome.value), outcome.value.checkpointId, again)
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
              : tag === "PantryAmountNotFree"
                ? t.plan.notFree
                : t.plan.saveFailed
        )
      }
      again()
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
    /** Records a meal's state, whether it was eaten, or the food set aside for it. */
    mark: (slot: MealSlot, progress: Omit<SlotProgressWrite, "version">, done: string) => {
      write(
        (api) => api.markSlot(week, slot.id, { version: slot.version, ...progress }),
        () => done,
        // Eating takes the set-aside food out of the Pantry, and undoing it puts it back.
        () => {
          reload()
          refreshIfRead()
        }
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
