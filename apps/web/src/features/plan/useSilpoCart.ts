import type { CartSyncResult, ItemMatch, ShoppingList, ShoppingListItemId, SilpoProductId } from "@refood/domain"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { readyToUndo, type UndoState } from "../undo/undo.ts"
import { useUndo } from "../undo/useUndo.ts"
import {
  cartLines,
  type Choices,
  type Found,
  type Matched,
  matchedItems,
  silpoProblem,
  type SilpoProblem,
  stillFitting
} from "./model/shopping.ts"

/** A cart change made from the list, with where its Undo stands. */
export interface Applied {
  readonly result: CartSyncResult
  readonly undo: UndoState
}

export interface SilpoCart {
  /** What Silpo answered that still fits the list. */
  readonly matches: readonly ItemMatch[]
  /** Everything Silpo answered, for naming the products of a cart change. */
  readonly answered: readonly ItemMatch[]
  readonly matched: readonly Matched[]
  /** The lines not ticked off yet. */
  readonly pending: number
  readonly working: boolean
  readonly problem: SilpoProblem | undefined
  readonly applied: Applied | undefined
  /** Asks Silpo what it has for each line. */
  readonly find: () => void
  /** Puts the chosen products in the cart, asking Silpo first when a line has no answer yet. */
  readonly sync: () => void
  readonly choose: (itemId: ShoppingListItemId, productId: SilpoProductId) => void
  readonly undo: (result: CartSyncResult) => void
}

/** Filling the Member's Silpo cart from a ShoppingList: what Silpo offers, the picks, and the change made. */
export const useSilpoCart = (list: ShoppingList): SilpoCart => {
  const { t } = useI18n()
  const run = useRun()
  const undoCheckpoint = useUndo()
  const { notify } = useNotices()
  const [found, setFound] = useState<Found | undefined>(undefined)
  const [choices, setChoices] = useState<Choices>(new Map())
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<SilpoProblem | undefined>(undefined)
  const [applied, setApplied] = useState<Applied | undefined>(undefined)

  const matches = stillFitting(list.items, found)
  const pendingItems = list.items.filter((item) => !item.checked)

  const ask = async (): Promise<readonly ItemMatch[] | undefined> => {
    const outcome = outcomeOf(await run(withApi((api) => api.matchList(list.id))))
    if (outcome._tag === "Ok") {
      setFound({ matches: outcome.value, names: new Map(list.items.map((item) => [item.id, item.name])) })
      return outcome.value
    }
    if (outcome._tag === "Err") setProblem(silpoProblem(outcome.error))
    return undefined
  }

  const fill = async () => {
    // Asks Silpo only when some line has no answer yet.
    const known = pendingItems.every((item) => matches.some((match) => match.itemId === item.id))
      ? matches
      : await ask()
    if (known === undefined) return
    const lines = cartLines(matchedItems(list.items, known, choices))
    if (lines.length === 0) {
      notify(t.shopping.nothingChosen)
      return
    }
    const outcome = outcomeOf(await run(withApi((api) => api.syncCart(list.id, list.version, lines))))
    if (outcome._tag === "Err") {
      setProblem(silpoProblem(outcome.error))
      return
    }
    if (outcome._tag !== "Ok") return
    setApplied({ result: outcome.value, undo: readyToUndo })
    notify(
      Option.isNone(outcome.value.checkpointId)
        ? t.shopping.nothingToAdd
        : t.shopping.synced(outcome.value.changed.filter((change) => change.to > change.from).length)
    )
  }

  const busyWith = (work: () => Promise<unknown>) => {
    setWorking(true)
    setProblem(undefined)
    void work().finally(() => {
      setWorking(false)
    })
  }

  return {
    matches,
    answered: found?.matches ?? [],
    matched: matchedItems(list.items, matches, choices),
    pending: pendingItems.length,
    working,
    problem,
    applied,
    find: () => {
      busyWith(ask)
    },
    sync: () => {
      busyWith(fill)
    },
    choose: (itemId, productId) => {
      setChoices((current) => new Map(current).set(itemId, productId))
    },
    undo: (result) => {
      Option.map(result.checkpointId, (checkpointId) =>
        undoCheckpoint(checkpointId, (state) => {
          setApplied((current) => (current?.result === result ? { result, undo: state } : current))
        })
      )
    }
  }
}
