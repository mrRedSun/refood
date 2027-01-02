import type { Locale, PantryChange, PantryItem, PantryItemId, PantryResult } from "@refood/domain"
import { type Effect, Option } from "effect"
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { PantryWriteError } from "../../api/pantryApi.ts"
import { outcomeOf, type UnexpectedFailure } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { calls, withApi } from "../../api/WebApi.ts"
import {
  emptyPantry,
  followVersion,
  type PantryEvent,
  pantryReducer,
  type PantryState,
  type Refusal
} from "./model/store.ts"
import { changeOf, repeatOn, type Tap, type Taps } from "./model/taps.ts"

/** How long after the last tap the taps are sent as one change. */
export const collectMs = 700

type ReadError = Effect.Error<typeof calls.pantry> | UnexpectedFailure

/** How a change made in a form ended. */
export type Submitted =
  | { readonly _tag: "Done" }
  /** Somebody else changed the item first; this is what it is now. */
  | { readonly _tag: "Conflict"; readonly now: PantryItem }
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Refused"; readonly reason: Refusal }

export interface PantryStore {
  readonly state: PantryState<ReadError>
  /** Reads the items again, after every write already on its way. */
  readonly refresh: () => void
  /** Reads again only when something has asked for the Pantry before, as after an Undo elsewhere. */
  readonly refreshIfRead: () => void
  readonly tap: (itemId: PantryItemId, tap: Tap) => void
  /** Sends every tap still being collected and waits for all writes. */
  readonly settle: () => Promise<void>
  /** Writes one change made by hand in a form. */
  readonly submit: (change: PantryChange) => Promise<Submitted>
  /** Makes refused taps again on what the item is now. */
  readonly repeat: (itemId: PantryItemId) => void
  readonly dismiss: (itemId: PantryItemId) => void
  /** Forgets which items the latest write changed, once they have been pointed out. */
  readonly noticed: () => void
  /** Keeps what is typed in the plain-words bar, across tabs. */
  readonly type: (text: string) => void
  /** Sends what was typed to the chef; the text stays unless something was changed. */
  readonly tell: (text: string, locale: Locale) => void
  /** Puts the chef's answer away. */
  readonly quiet: () => void
}

const PantryContext = createContext<PantryStore | undefined>(undefined)

const refusalOf = (error: PantryWriteError | UnexpectedFailure): Refusal => {
  switch (error._tag) {
    case "PantryFull":
      return "full"
    case "PantryUnitMismatch":
    case "PantryUnitNotConvertible":
      return "unit"
    case "PantryAmountTooLarge":
      return "tooLarge"
    // The app links no food to a Recipe yet, so it is not told of that apart.
    case "PantryItemNotFound":
    case "PantryRecipeNotFound":
    case "RevisionConflict":
    case "SignInRequired":
    case "HouseholdRequired":
    case "ApiUnavailable":
    case "UnexpectedFailure":
      return "unreachable"
  }
}

type Sent =
  | { readonly _tag: "Written"; readonly result: PantryResult }
  | { readonly _tag: "Failed"; readonly error: PantryWriteError | UnexpectedFailure }
  | { readonly _tag: "Interrupted" }

/**
 * The Household's Pantry, one for the whole app, so a change made just before leaving the tab is
 * still written and still said. Writes go one at a time, each on the version the one before answered.
 * Nothing is read until a view asks.
 */
export const PantryProvider = ({ children }: { readonly children: ReactNode }) => {
  const run = useRun()
  const [state, setState] = useState<PantryState<ReadError>>(emptyPantry)
  // The same state, readable by writes between renders.
  const latest = useRef(state)
  const dispatch = useCallback((event: PantryEvent<ReadError>) => {
    latest.current = pantryReducer(latest.current, event)
    setState(latest.current)
  }, [])
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const timers = useRef(new Map<PantryItemId, number>())
  const asked = useRef(false)

  const enqueue = useCallback(<A,>(job: () => Promise<A>): Promise<A> => {
    const next = queue.current.then(job)
    // A job that fails by a defect must not stop the ones after it.
    queue.current = next.catch(() => undefined)
    return next
  }, [])

  /** Whether the items were read. */
  const read = useCallback(async (): Promise<boolean> => {
    const outcome = outcomeOf(await run(calls.pantry))
    if (outcome._tag === "Ok") dispatch({ _tag: "Read", action: { _tag: "Succeeded", value: outcome.value } })
    else if (outcome._tag === "Err") dispatch({ _tag: "Read", action: { _tag: "Failed", error: outcome.error } })
    return outcome._tag === "Ok"
  }, [run, dispatch])

  const refresh = useCallback(() => {
    asked.current = true
    dispatch({ _tag: "Read", action: { _tag: "Started" } })
    void enqueue(read)
  }, [dispatch, enqueue, read])

  const refreshIfRead = useCallback(() => {
    if (asked.current) refresh()
  }, [refresh])

  const send = useCallback(
    async (change: PantryChange): Promise<Sent> => {
      const outcome = outcomeOf(await run(withApi((api) => api.changePantry([change]))))
      switch (outcome._tag) {
        case "Ok":
          return { _tag: "Written", result: outcome.value }
        case "Err":
          return { _tag: "Failed", error: outcome.error }
        case "Interrupted":
          return { _tag: "Interrupted" }
      }
    },
    [run]
  )

  /** The item as it is now, or whether it is gone, or that it could not be read. */
  const readItem = useCallback(
    async (itemId: PantryItemId) => {
      if (!(await read())) return { _tag: "Unread" } as const
      const { items } = latest.current
      const item = items._tag === "Ready" ? items.value.find((candidate) => candidate.id === itemId) : undefined
      return item === undefined ? ({ _tag: "Gone" } as const) : ({ _tag: "There", item } as const)
    },
    [read]
  )

  const report = useCallback(
    (result: Pick<PantryResult, "changed" | "checkpointId">) => {
      if (result.changed.length === 0) return
      dispatch({
        _tag: "Reported",
        report: { _tag: "Changed", changed: result.changed, checkpointId: result.checkpointId }
      })
    },
    [dispatch]
  )

  const write = useCallback(
    async (taps: Taps, name: string): Promise<void> => {
      // Dropped since it was queued, because the write before it was refused.
      if (!latest.current.sending.has(taps.itemId)) return
      const version = followVersion(latest.current.versions, taps.itemId, taps.version)
      const sent = await send(changeOf(taps, version))
      if (sent._tag === "Interrupted") return
      if (sent._tag === "Written") {
        dispatch({ _tag: "Written", result: sent.result, taps, pointOut: false })
        report(sent.result)
        return
      }
      // Whether it was written is not known after every failure, so the items are read again.
      const now = await readItem(taps.itemId)
      dispatch({ _tag: "Dropped", itemId: taps.itemId })
      const stale = sent.error._tag === "RevisionConflict" || sent.error._tag === "PantryItemNotFound"
      if (stale && now._tag === "There") dispatch({ _tag: "Conflicted", taps })
      else if (stale && now._tag === "Gone") dispatch({ _tag: "Reported", report: { _tag: "Gone", name } })
      else dispatch({ _tag: "Reported", report: { _tag: "Refused", reason: refusalOf(sent.error) } })
    },
    [send, readItem, dispatch, report]
  )

  const flush = useCallback(
    (itemId: PantryItemId) => {
      window.clearTimeout(timers.current.get(itemId))
      timers.current.delete(itemId)
      dispatch({ _tag: "Flushed", itemId })
      const taps = latest.current.sending.get(itemId)
      const { items } = latest.current
      const name = items._tag === "Ready" ? items.value.find((item) => item.id === itemId)?.name : undefined
      if (taps !== undefined) void enqueue(() => write(taps, name ?? ""))
    },
    [dispatch, enqueue, write]
  )

  const tap = useCallback(
    (itemId: PantryItemId, one: Tap) => {
      dispatch({ _tag: "Tapped", itemId, tap: one })
      window.clearTimeout(timers.current.get(itemId))
      timers.current.set(
        itemId,
        window.setTimeout(() => {
          flush(itemId)
        }, collectMs)
      )
    },
    [dispatch, flush]
  )

  const flushAll = useCallback(() => {
    for (const itemId of [...timers.current.keys()]) flush(itemId)
  }, [flush])

  const settle = useCallback(async () => {
    flushAll()
    await queue.current
  }, [flushAll])

  const submit = useCallback(
    (change: PantryChange): Promise<Submitted> => {
      flushAll()
      return enqueue(async (): Promise<Submitted> => {
        const sent = await send(
          change._tag === "Add"
            ? change
            : { ...change, version: followVersion(latest.current.versions, change.itemId, change.version) }
        )
        if (sent._tag === "Written") {
          dispatch({ _tag: "Written", result: sent.result, taps: undefined, pointOut: true })
          report(sent.result)
          return { _tag: "Done" }
        }
        if (sent._tag === "Interrupted") return { _tag: "Refused", reason: "unreachable" }
        if (
          change._tag !== "Add" &&
          (sent.error._tag === "RevisionConflict" || sent.error._tag === "PantryItemNotFound")
        ) {
          const now = await readItem(change.itemId)
          if (now._tag === "Gone") return { _tag: "Gone" }
          if (now._tag === "There") return { _tag: "Conflict", now: now.item }
          return { _tag: "Refused", reason: "unreachable" }
        }
        await read()
        return { _tag: "Refused", reason: refusalOf(sent.error) }
      })
    },
    [flushAll, enqueue, send, dispatch, report, readItem, read]
  )

  const repeat = useCallback(
    (itemId: PantryItemId) => {
      const taps = latest.current.conflicts.get(itemId)
      const { items } = latest.current
      const now = items._tag === "Ready" ? items.value.find((item) => item.id === itemId) : undefined
      if (taps === undefined || now === undefined) return
      const again = repeatOn(taps, now)
      if (again === undefined) {
        // Somebody else has already done what was asked.
        dispatch({ _tag: "Dismissed", itemId })
        return
      }
      dispatch({ _tag: "Resent", taps: again })
      void enqueue(() => write(again, now.name))
    },
    [dispatch, enqueue, write]
  )

  const dismiss = useCallback(
    (itemId: PantryItemId) => {
      dispatch({ _tag: "Dismissed", itemId })
    },
    [dispatch]
  )
  const noticed = useCallback(() => {
    dispatch({ _tag: "Noticed" })
  }, [dispatch])

  const type = useCallback(
    (text: string) => {
      dispatch({ _tag: "Typed", text })
    },
    [dispatch]
  )

  const quiet = useCallback(() => {
    dispatch({ _tag: "Bar", bar: { text: latest.current.bar.text, status: { _tag: "Idle" } } })
  }, [dispatch])

  const tell = useCallback(
    (text: string, locale: Locale) => {
      if (latest.current.bar.status._tag === "Working") return
      dispatch({ _tag: "Bar", bar: { text, status: { _tag: "Working", since: performance.now() } } })
      void (async () => {
        // The chef reads what is written, so the taps go first. The queue stays free while it thinks.
        await settle()
        const outcome = outcomeOf(await run(withApi((api) => api.tellPantry(text, locale))))
        if (outcome._tag === "Interrupted") {
          quiet()
          return
        }
        if (outcome._tag === "Err") {
          const why = outcome.error._tag === "PantryChefUnavailable" ? outcome.error.failure : undefined
          const status = { _tag: "Failed" as const, ...(why === undefined ? {} : { failure: why }) }
          dispatch({ _tag: "Bar", bar: { text: latest.current.bar.text, status } })
          // It is not known whether anything was changed before the answer was lost.
          void enqueue(read)
          return
        }
        const told = outcome.value
        if (told._tag === "Unchanged") {
          dispatch({ _tag: "Bar", bar: { text: latest.current.bar.text, status: { _tag: "Said", words: told.words } } })
          return
        }
        await enqueue(read)
        dispatch({ _tag: "Told", changed: told.changed })
        report(told)
        const status = Option.match(told.words, {
          onNone: () => ({ _tag: "Idle" }) as const,
          onSome: (words) => ({ _tag: "Said", words }) as const
        })
        // Something typed while the chef worked is the next message, and stays.
        const typed = latest.current.bar.text
        dispatch({ _tag: "Bar", bar: { text: typed.trim() === text ? "" : typed, status } })
      })()
    },
    [dispatch, settle, run, quiet, enqueue, read, report]
  )

  // A page put away may never run its timers again.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") flushAll()
    }
    document.addEventListener("visibilitychange", hidden)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
    }
  }, [flushAll])

  const store = useMemo<PantryStore>(
    () => ({ state, refresh, refreshIfRead, tap, settle, submit, repeat, dismiss, noticed, type, tell, quiet }),
    [state, refresh, refreshIfRead, tap, settle, submit, repeat, dismiss, noticed, type, tell, quiet]
  )

  return <PantryContext value={store}>{children}</PantryContext>
}

export const usePantryStore = (): PantryStore => {
  const store = use(PantryContext)
  // A wiring mistake, not a runtime state.
  if (store === undefined) throw new Error("usePantryStore needs a PantryProvider above it")
  return store
}
