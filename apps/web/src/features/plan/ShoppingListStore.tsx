import type { AgentCheckpointId, ShoppingList, ShoppingListItemId } from "@refood/domain"
import { Effect, Option } from "effect"
import { createContext, use, useCallback, useMemo, useReducer, useRef, useState, type ReactNode } from "react"
import { loading, outcomeOf, remoteReducer, type Remote, type UnexpectedFailure } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { calls, withApi, type WebApiShape } from "../../api/WebApi.ts"
import type { PendingTicks } from "./shopping.ts"

export type ListWrite = (
  api: WebApiShape,
  list: ShoppingList
) => Effect.Effect<{ readonly list: ShoppingList; readonly checkpointId: AgentCheckpointId }, { readonly _tag: string }>

export type Written =
  | { readonly _tag: "Written"; readonly checkpointId: AgentCheckpointId }
  /** `error` is the api's tag; none when there was no list or no answer. */
  | { readonly _tag: "Refused"; readonly error: Option.Option<string> }

type ReadError = Effect.Error<typeof calls.currentList> | UnexpectedFailure
export type CurrentList = Remote<Option.Option<ShoppingList>, ReadError>

export interface ShoppingListStore {
  readonly state: CurrentList
  /** Ticks the api has not answered yet. */
  readonly pending: PendingTicks
  readonly saving: boolean
  /** Reads the list again, after every write already on its way. */
  readonly refresh: () => void
  /** Reads again only when something has asked for the list before, as after an Undo elsewhere. */
  readonly refreshIfRead: () => void
  /** Shows a list a call answered with, without reading it again. */
  readonly show: (list: ShoppingList) => void
  /** Writes one at a time, each based on the version the one before it answered. */
  readonly write: (call: ListWrite) => Promise<Written>
  readonly hold: (itemId: ShoppingListItemId, checked: boolean) => void
  readonly release: (itemId: ShoppingListItemId, checked: boolean) => void
}

const ShoppingListContext = createContext<ShoppingListStore | undefined>(undefined)

/**
 * The current ShoppingList, one for the whole app, so a tick in the chat and in the plan tab is the
 * same tick. Nothing is read until a view asks.
 */
export const ShoppingListProvider = ({ children }: { readonly children: ReactNode }) => {
  const run = useRun()
  const [state, dispatch] = useReducer(remoteReducer<Option.Option<ShoppingList>, ReadError>, loading)
  const [pending, setPending] = useState<PendingTicks>(new Map())
  const [saving, setSaving] = useState(0)
  const latest = useRef<ShoppingList | undefined>(undefined)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  // A read that is queued and not yet started answers for every later ask.
  const waiting = useRef(false)
  const asked = useRef(false)
  // Counts the lists shown, so a read that started before one does not put an older list back.
  const shown = useRef(0)

  const refresh = useCallback(() => {
    asked.current = true
    if (waiting.current) return
    waiting.current = true
    dispatch({ _tag: "Started" })
    queue.current = queue.current.then(async () => {
      waiting.current = false
      const before = shown.current
      const outcome = outcomeOf(await run(calls.currentList))
      if (shown.current !== before) return
      if (outcome._tag === "Ok") {
        latest.current = Option.getOrUndefined(outcome.value)
        dispatch({ _tag: "Succeeded", value: outcome.value })
      } else if (outcome._tag === "Err") {
        dispatch({ _tag: "Failed", error: outcome.error })
      }
    })
  }, [run])

  const refreshIfRead = useCallback(() => {
    if (asked.current) refresh()
  }, [refresh])

  const show = useCallback((list: ShoppingList) => {
    asked.current = true
    shown.current += 1
    latest.current = list
    dispatch({ _tag: "Succeeded", value: Option.some(list) })
  }, [])

  const write = useCallback(
    (call: ListWrite): Promise<Written> => {
      setSaving((count) => count + 1)
      const next = queue.current.then(async (): Promise<Written> => {
        const list = latest.current
        const outcome = list === undefined ? undefined : outcomeOf(await run(withApi((api) => call(api, list))))
        setSaving((count) => count - 1)
        if (outcome?._tag === "Ok") {
          show(outcome.value.list)
          return { _tag: "Written", checkpointId: outcome.value.checkpointId }
        }
        return {
          _tag: "Refused",
          error: outcome?._tag === "Err" ? Option.some(outcome.error._tag) : Option.none()
        }
      })
      queue.current = next
      return next
    },
    [run, show]
  )

  const hold = useCallback((itemId: ShoppingListItemId, checked: boolean) => {
    setPending((current) => new Map(current).set(itemId, checked))
  }, [])

  const release = useCallback((itemId: ShoppingListItemId, checked: boolean) => {
    setPending((current) => {
      // A newer tap on the same line is still on its way.
      if (current.get(itemId) !== checked) return current
      const next = new Map(current)
      next.delete(itemId)
      return next
    })
  }, [])

  const store = useMemo<ShoppingListStore>(
    () => ({ state, pending, saving: saving > 0, refresh, refreshIfRead, show, write, hold, release }),
    [state, pending, saving, refresh, refreshIfRead, show, write, hold, release]
  )

  return <ShoppingListContext value={store}>{children}</ShoppingListContext>
}

export const useShoppingStore = (): ShoppingListStore => {
  const store = use(ShoppingListContext)
  // A wiring mistake, not a runtime state.
  if (store === undefined) throw new Error("useShoppingStore needs a ShoppingListProvider above it")
  return store
}
