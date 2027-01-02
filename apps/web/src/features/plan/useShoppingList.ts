import type { AgentCheckpointId, ShoppingListItemId } from "@refood/domain"
import { Option } from "effect"
import { useCallback } from "react"
import { useNotices } from "../../app/Notices.tsx"
import type { UnexpectedFailure } from "../../api/remote.ts"
import type { Dictionary } from "../../i18n/dictionary.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useShoppingStore, type ListWrite, type ListWriteError, type WriteOptions } from "./ShoppingListStore.tsx"

export type { ListWrite } from "./ShoppingListStore.tsx"

/** What the Member is told of a refused write. Each error the contract names is a case of its own. */
export const refusalText = (t: Dictionary, error: ListWriteError | UnexpectedFailure | undefined): string => {
  if (error === undefined) return t.shopping.saveFailed
  switch (error._tag) {
    case "ShoppingListFull":
      return t.shopping.listFull
    case "PantryFull":
      return t.shopping.pantryFull
    case "PantryUnitNotConvertible":
      return t.pantry.refused.unit
    case "PantryAmountTooLarge":
      return t.pantry.refused.tooLarge
    case "RevisionConflict":
    case "ShoppingItemNotFound":
    case "ShoppingListNotFound":
    case "HouseholdRequired":
    case "SignInRequired":
    case "ApiUnavailable":
    case "UnexpectedFailure":
      return t.shopping.saveFailed
  }
}

/** Writes to the shared list, saying when one is refused. Ticks show at once. */
export const useShoppingList = () => {
  const { t } = useI18n()
  const { notify } = useNotices()
  const { write: send, refresh, hold, release, parking, park, sendWaiting, pending, saving } = useShoppingStore()

  const refused = useCallback(
    (error: ListWriteError | UnexpectedFailure | undefined) => {
      notify(refusalText(t, error))
      // After a crossed write the store has already read the list again.
      if (error?._tag !== "RevisionConflict") refresh()
    },
    [refresh, notify, t]
  )

  const write = useCallback(
    async (call: ListWrite, options?: WriteOptions): Promise<AgentCheckpointId | undefined> => {
      const written = await send(call, options)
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
      // A tick says where the line should end up, so another Member's change first does not stop it.
      void send((api, current) => api.patchItem(current.id, itemId, { version: current.version, checked }), {
        again: true
      }).then((written) => {
        const error = written._tag === "Refused" ? Option.getOrUndefined(written.error) : undefined
        if (error?._tag === "ApiUnavailable") {
          park(itemId, checked)
          return
        }
        if (written._tag === "Refused") refused(error)
        release(itemId, checked)
      })
    },
    [send, refused, hold, release, parking, park, sendWaiting]
  )

  /** Takes a line's hint: the item it names is this food, so the line is ticked. */
  const accept = useCallback(
    (itemId: ShoppingListItemId) => {
      hold(itemId, true)
      // Not made again after a crossed write: the hint on the line as it is now may be another.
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
