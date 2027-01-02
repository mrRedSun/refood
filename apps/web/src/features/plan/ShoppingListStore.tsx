import { RevisionConflict, type AgentCheckpointId, type ShoppingList, type ShoppingListItemId } from "@refood/domain"
import { Effect, Option } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode
} from "react"
import {
  loading,
  outcomeOf,
  remoteReducer,
  type Outcome,
  type Remote,
  type UnexpectedFailure
} from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { calls, withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useMember } from "../../session/Session.tsx"
import {
  localTickStore,
  park as parkTick,
  sameList,
  sendParked,
  withoutSent,
  type ParkedTicks,
  type TickStore
} from "./offlineTicks.ts"
import type { PendingTicks } from "./model/shopping.ts"

/**
 * What the contract lets a write to the list fail with. `removeItem` answers as `patchItem` does. A
 * call that gains an error not named here no longer fits a `ListWrite`, so the typecheck asks for it.
 */
export type ListWriteError =
  | Effect.Error<ReturnType<WebApiShape["addItem"]>>
  | Effect.Error<ReturnType<WebApiShape["patchItem"]>>
  | Effect.Error<ReturnType<WebApiShape["addBought"]>>

export type ListWrite = (
  api: WebApiShape,
  list: ShoppingList
) => Effect.Effect<{ readonly list: ShoppingList; readonly checkpointId: AgentCheckpointId }, ListWriteError>

export type Written =
  | { readonly _tag: "Written"; readonly checkpointId: AgentCheckpointId }
  /** `error` is what the api or the runtime answered; none when there was no list to write to. */
  | { readonly _tag: "Refused"; readonly error: Option.Option<ListWriteError | UnexpectedFailure> }

type Attempt = Outcome<{ readonly list: ShoppingList; readonly checkpointId: AgentCheckpointId }, ListWriteError>

export interface WriteOptions {
  /**
   * Makes the write again, once, on the list as it is now when another write crossed it. For a write
   * that states where the list should end up, as a tick does, whatever the version.
   */
  readonly again?: boolean
}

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
  /**
   * Writes one at a time, each based on the version the one before it answered. A write that another
   * Member's crossed reads the list again before the next one starts.
   */
  readonly write: (call: ListWrite, options?: WriteOptions) => Promise<Written>
  readonly hold: (itemId: ShoppingListItemId, checked: boolean) => void
  readonly release: (itemId: ShoppingListItemId, checked: boolean) => void
  /** Whether ticks made without a connection are waiting, so a new one waits behind them. */
  readonly parking: () => boolean
  /** Keeps a tick the api could not be reached for, held on screen, to send once it can. */
  readonly park: (itemId: ShoppingListItemId, checked: boolean) => void
  /** Sends the ticks waiting, if any and none are on their way already. */
  readonly sendWaiting: () => void
  /** Counts the times ticks made offline had to be given up, for the one notice that says so. */
  readonly lostTicks: number
}

const browserTicks = localTickStore(() => window.localStorage)

const ShoppingListContext = createContext<ShoppingListStore | undefined>(undefined)

/**
 * The current ShoppingList, one for the whole app, so a tick in the chat and in the plan tab is the
 * same tick. Nothing is read until a view asks.
 */
export const ShoppingListProvider = ({
  children,
  ticks = browserTicks
}: {
  readonly children: ReactNode
  readonly ticks?: TickStore
}) => {
  const run = useRun()
  const [state, dispatch] = useReducer(remoteReducer<Option.Option<ShoppingList>, ReadError>, loading)
  // Ticks kept from before a reload show as made, until they are sent.
  const memberId = useMember()?.id
  const [pending, setPending] = useState<PendingTicks>(() => {
    const parked = ticks.read()
    return new Map(parked?.memberId === memberId ? parked?.ticks : undefined)
  })
  const [lostTicks, setLostTicks] = useState(0)
  const replaying = useRef(false)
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

  /** Shows a list, or none, that a call answered with, so the next write is based on it. */
  const showRead = useCallback((list: Option.Option<ShoppingList>) => {
    asked.current = true
    shown.current += 1
    latest.current = Option.getOrUndefined(list)
    dispatch({ _tag: "Succeeded", value: list })
  }, [])

  const show = useCallback(
    (list: ShoppingList) => {
      showRead(Option.some(list))
    },
    [showRead]
  )

  // Counts the times another Member's write was found first, so a write queued before then knows.
  const crossed = useRef(0)

  const write = useCallback(
    (call: ListWrite, options: WriteOptions = {}): Promise<Written> => {
      setSaving((count) => count + 1)
      const queuedAt = crossed.current
      const next = queue.current.then(async (): Promise<Written> => {
        const attempt = async (list: ShoppingList | undefined): Promise<Attempt | undefined> =>
          list === undefined ? undefined : outcomeOf(await run(withApi((api) => call(api, list))))
        const behind = latest.current
        // Made on a list the Member has not seen since: only a write that says where to end up may go on.
        let outcome: Attempt | undefined =
          queuedAt !== crossed.current && options.again !== true && behind !== undefined
            ? { _tag: "Err", error: new RevisionConflict({ kind: "ShoppingList", current: behind.version }) }
            : await attempt(behind)
        if (outcome?._tag === "Err" && outcome.error._tag === "RevisionConflict" && queuedAt === crossed.current) {
          // Another Member wrote first: the list is read again inside the queue, before the next write starts.
          crossed.current += 1
          const read = outcomeOf(await run(calls.currentList))
          if (read._tag === "Ok") {
            showRead(read.value)
            if (options.again === true) outcome = await attempt(Option.getOrUndefined(read.value))
          } else if (read._tag === "Err") {
            // The reason the list could not be read, such as no connection, is the one that counts.
            outcome = read
          }
        }
        setSaving((count) => count - 1)
        if (outcome?._tag === "Ok") {
          show(outcome.value.list)
          return { _tag: "Written", checkpointId: outcome.value.checkpointId }
        }
        return {
          _tag: "Refused",
          error: outcome?._tag === "Err" ? Option.some(outcome.error) : Option.none()
        }
      })
      queue.current = next
      return next
    },
    [run, show, showRead]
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

  // Ticks kept on the device are this Member's own, or none at all.
  const mine = useCallback(() => {
    const parked = ticks.read()
    return parked !== undefined && parked.memberId === memberId ? parked : undefined
  }, [ticks, memberId])

  const parking = useCallback(() => mine() !== undefined, [mine])

  const releaseAll = useCallback((sent: PendingTicks) => {
    setPending((current) => {
      const next = new Map(current)
      for (const [itemId, checked] of sent) if (next.get(itemId) === checked) next.delete(itemId)
      return next
    })
  }, [])

  /** Gives up the ticks for a list that is gone, or that the api refused, and says so once. */
  const giveUp = useCallback(
    (parked: ParkedTicks) => {
      const now = mine()
      // Ticks made on the same list meanwhile have nowhere to go either.
      const lost = now !== undefined && sameList(now, parked) ? now : parked
      if (lost === now) ticks.write(undefined)
      releaseAll(new Map([...parked.ticks, ...lost.ticks]))
      setLostTicks((count) => count + 1)
    },
    [mine, ticks, releaseAll]
  )

  const park = useCallback(
    (itemId: ShoppingListItemId, checked: boolean) => {
      const list = latest.current
      if (list === undefined || memberId === undefined) return
      const parked = mine()
      if (parked !== undefined && parked.listId !== list.id) giveUp(parked)
      ticks.write(parkTick(mine(), { memberId, listId: list.id }, itemId, checked))
    },
    [ticks, memberId, mine, giveUp]
  )

  // Sends what was ticked offline, after every write already on its way.
  const replay = useCallback(
    function replay(): void {
      const parked = mine()
      if (parked === undefined || replaying.current) return
      replaying.current = true
      queue.current = queue.current.then(async () => {
        const outcome = outcomeOf(await run(withApi((api) => sendParked(api, parked))))
        replaying.current = false
        // Unreachable, or signed out meanwhile: they wait for the next chance, or the next sign-in.
        if (
          outcome._tag === "Interrupted" ||
          (outcome._tag === "Err" &&
            (outcome.error._tag === "ApiUnavailable" || outcome.error._tag === "SignInRequired"))
        )
          return
        if (outcome._tag === "Ok") {
          if (Option.isSome(outcome.value.list)) show(outcome.value.list.value)
          if (outcome.value.sent) {
            ticks.write(withoutSent(mine(), parked))
            releaseAll(parked.ticks)
            // Ticks made while these were on their way go next.
            replay()
            return
          }
        }
        // Refused, or the list is another by now.
        giveUp(parked)
        if (outcome._tag === "Err") refresh()
      })
    },
    [mine, ticks, run, show, refresh, releaseAll, giveUp]
  )

  // A connection that comes back, the page coming back to the foreground, or the app opening with
  // ticks from before are each a chance to send them; while some wait and the browser says it is
  // online, the api is asked again every half minute.
  useEffect(() => {
    // Another Member's, left from before they signed out: never sent, never shown.
    const parked = ticks.read()
    if (parked !== undefined && parked.memberId !== memberId) ticks.write(undefined)
  }, [ticks, memberId])

  useEffect(() => {
    const attempt = () => {
      if (document.visibilityState === "visible" && navigator.onLine) replay()
    }
    attempt()
    window.addEventListener("online", attempt)
    document.addEventListener("visibilitychange", attempt)
    const timer = window.setInterval(() => {
      if (parking()) attempt()
    }, 30_000)
    return () => {
      window.removeEventListener("online", attempt)
      document.removeEventListener("visibilitychange", attempt)
      window.clearInterval(timer)
    }
  }, [replay, parking])

  const store = useMemo<ShoppingListStore>(
    () => ({
      state,
      pending,
      saving: saving > 0,
      refresh,
      refreshIfRead,
      show,
      write,
      hold,
      release,
      parking,
      park,
      sendWaiting: replay,
      lostTicks
    }),
    [state, pending, saving, refresh, refreshIfRead, show, write, hold, release, parking, park, replay, lostTicks]
  )

  return <ShoppingListContext value={store}>{children}</ShoppingListContext>
}

export const useShoppingStore = (): ShoppingListStore => {
  const store = use(ShoppingListContext)
  // A wiring mistake, not a runtime state.
  if (store === undefined) throw new Error("useShoppingStore needs a ShoppingListProvider above it")
  return store
}
