import type { AgentCheckpointId } from "@refood/domain"
import type { Effect } from "effect"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import type { ShoppingList, ShoppingListItemId } from "../../api/planContract.ts"
import { withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import type { PendingTicks } from "./shopping.ts"

export type ListWrite = (
  api: WebApiShape,
  list: ShoppingList
) => Effect.Effect<{ readonly list: ShoppingList; readonly checkpointId: AgentCheckpointId }, { readonly _tag: string }>

/**
 * Writes to the list one at a time, each based on the version the one before it answered, so quick
 * taps never conflict with each other. Ticks show at once.
 */
export const useShoppingList = (list: ShoppingList, replace: (list: ShoppingList) => void, reload: () => void) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const latest = useRef(list)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [pending, setPending] = useState<PendingTicks>(new Map())
  const [saving, setSaving] = useState(0)

  useLayoutEffect(() => {
    latest.current = list
  }, [list])

  const write = useCallback(
    (call: ListWrite): Promise<AgentCheckpointId | undefined> => {
      setSaving((count) => count + 1)
      const next = queue.current.then(async () => {
        const outcome = outcomeOf(await run(withApi((api) => call(api, latest.current))))
        setSaving((count) => count - 1)
        if (outcome._tag === "Ok") {
          latest.current = outcome.value.list
          replace(outcome.value.list)
          return outcome.value.checkpointId
        }
        const full = outcome._tag === "Err" && outcome.error._tag === "ShoppingListFull"
        notify(full ? t.shopping.listFull : t.shopping.saveFailed)
        reload()
        return undefined
      })
      queue.current = next
      return next
    },
    [run, replace, reload, notify, t]
  )

  const tick = useCallback(
    (itemId: ShoppingListItemId, checked: boolean) => {
      setPending((current) => new Map(current).set(itemId, checked))
      void write((api, current) => api.patchItem(current.id, itemId, { version: current.version, checked })).then(
        () => {
          setPending((current) => {
            // A newer tap on the same line is still on its way.
            if (current.get(itemId) !== checked) return current
            const next = new Map(current)
            next.delete(itemId)
            return next
          })
        }
      )
    },
    [write]
  )

  return { write, tick, pending, saving: saving > 0 }
}
