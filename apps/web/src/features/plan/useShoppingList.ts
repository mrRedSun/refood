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
  const { write: send, refresh, hold, release, parking, park, sendWaiting, pending, saving } = useShoppingStore()

  const refused = useCallback(
    (error: string | undefined) => {
      notify(
        error === "ShoppingListFull"
          ? t.shopping.listFull
          : error === "PantryFull"
            ? t.shopping.pantryFull
            : t.shopping.saveFailed
      )
      refresh()
    },
    [refresh, notify, t]
  )

  const write = useCallback(
    async (call: ListWrite): Promise<AgentCheckpointId | undefined> => {
      const written = await send(call)
      if (written._tag === "Written") return written.checkpointId
      refused(Option.getOrUndefined(written.error))
      return undefined
    },
    [send, refused]
  )

  /** A tick without a connection is kept and sent once there is one; it stays ticked meanwhile. */
  const tick = useCallback(
    (itemId: ShoppingListItemId, checked: boolean) => {
      hold(itemId, checked)
      // Behind ticks that are already waiting, so they reach the api in the order they were made.
      if (parking()) {
        park(itemId, checked)
        // The api may be back without the browser saying so, as after a restart.
        if (navigator.onLine) sendWaiting()
        return
      }
      void send((api, current) => api.patchItem(current.id, itemId, { version: current.version, checked })).then(
        (written) => {
          const error = written._tag === "Refused" ? Option.getOrUndefined(written.error) : undefined
          if (error === "ApiUnavailable") {
            park(itemId, checked)
            return
          }
          if (written._tag === "Refused") refused(error)
          release(itemId, checked)
        }
      )
    },
    [send, refused, hold, release, parking, park, sendWaiting]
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
