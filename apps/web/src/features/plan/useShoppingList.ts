import type { AgentCheckpointId, ShoppingListItemId } from "@refood/domain"
import { Option } from "effect"
import { useCallback } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useShoppingStore, type ListWrite } from "./ShoppingListStore.tsx"

export type { ListWrite } from "./ShoppingListStore.tsx"

/** Writes to the shared list, saying when one is refused. Ticks show at once. */
export const useShoppingList = () => {
  const { t } = useI18n()
  const { notify } = useNotices()
  const { write: send, refresh, hold, release, pending, saving } = useShoppingStore()

  const write = useCallback(
    async (call: ListWrite): Promise<AgentCheckpointId | undefined> => {
      const written = await send(call)
      if (written._tag === "Written") return written.checkpointId
      const error = Option.getOrUndefined(written.error)
      notify(
        error === "ShoppingListFull"
          ? t.shopping.listFull
          : error === "PantryFull"
            ? t.shopping.pantryFull
            : t.shopping.saveFailed
      )
      refresh()
      return undefined
    },
    [send, refresh, notify, t]
  )

  const tick = useCallback(
    (itemId: ShoppingListItemId, checked: boolean) => {
      hold(itemId, checked)
      void write((api, current) => api.patchItem(current.id, itemId, { version: current.version, checked })).then(
        () => {
          release(itemId, checked)
        }
      )
    },
    [write, hold, release]
  )

  /** Takes a line's hint: the item it names is this food, so the line is ticked. */
  const accept = useCallback(
    (itemId: ShoppingListItemId) => {
      hold(itemId, true)
      void write((api, current) =>
        api.patchItem(current.id, itemId, { version: current.version, acceptHint: true })
      ).then(() => {
        release(itemId, true)
      })
    },
    [write, hold, release]
  )

  return { write, tick, accept, pending, saving }
}
