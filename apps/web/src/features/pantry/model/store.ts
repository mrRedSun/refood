import type { ServiceCause } from "@refood/domain"
import type {
  AgentCheckpointId,
  AggregateVersion,
  PantryItem,
  PantryItemChange,
  PantryItemId,
  PantryResult
} from "@refood/domain"
import { sortPantry } from "@refood/domain"
import { type Remote, type RemoteAction, remoteReducer } from "../../../api/remote.ts"
import { shownItem, type Tap, tapped, type Taps } from "./taps.ts"

// What the Pantry screens hold: the items as the api last gave them, and the taps on their way.

/** Why a write was refused, as the Member is told. */
export type Refusal = "full" | "unit" | "tooLarge" | "unreachable"

/** The plain-words bar: what is typed in it, and what became of what was sent. */
export interface Bar {
  readonly text: string
  readonly status:
    | { readonly _tag: "Idle" }
    | { readonly _tag: "Working"; readonly since: number }
    /** The chef's question or remark. */
    | { readonly _tag: "Said"; readonly words: string }
    | { readonly _tag: "Failed"; readonly failure?: ServiceCause }
}

/** What the latest write came to, said once in a notice. */
export type Report =
  | {
      readonly _tag: "Changed"
      readonly changed: readonly PantryItemChange[]
      readonly checkpointId: AgentCheckpointId
    }
  | { readonly _tag: "Refused"; readonly reason: Refusal }
  | { readonly _tag: "Gone"; readonly name: string }

export interface PantryState<E> {
  readonly items: Remote<readonly PantryItem[], E>
  /** Taps still being collected. */
  readonly waiting: ReadonlyMap<PantryItemId, Taps>
  /** Taps on their way to the api. */
  readonly sending: ReadonlyMap<PantryItemId, Taps>
  /** Taps refused because somebody else changed the item, kept so they can be repeated. */
  readonly conflicts: ReadonlyMap<PantryItemId, Taps>
  /** The version each of our own writes turned an item's version into. */
  readonly versions: ReadonlyMap<string, AggregateVersion>
  readonly report: { readonly id: number; readonly report: Report } | undefined
  /** Items the latest write changed, to point them out. */
  readonly fresh: ReadonlySet<PantryItemId>
  readonly bar: Bar
}

export type PantryEvent<E> =
  | { readonly _tag: "Read"; readonly action: RemoteAction<readonly PantryItem[], E> }
  | { readonly _tag: "Tapped"; readonly itemId: PantryItemId; readonly tap: Tap }
  | { readonly _tag: "Flushed"; readonly itemId: PantryItemId }
  | {
      readonly _tag: "Written"
      readonly result: PantryResult
      /** The taps this write carried, if it was made of taps. */
      readonly taps: Taps | undefined
      readonly pointOut: boolean
    }
  /** The api refused: what was collected for the item is dropped. */
  | { readonly _tag: "Dropped"; readonly itemId: PantryItemId }
  | { readonly _tag: "Conflicted"; readonly taps: Taps }
  /** Refused taps, made again on what the item is now and on their way. */
  | { readonly _tag: "Resent"; readonly taps: Taps }
  | { readonly _tag: "Dismissed"; readonly itemId: PantryItemId }
  | { readonly _tag: "Reported"; readonly report: Report }
  | { readonly _tag: "Noticed" }
  | { readonly _tag: "Typed"; readonly text: string }
  | { readonly _tag: "Bar"; readonly bar: Bar }
  /** Items the chef changed. Their versions are not followed: to taps on the way it is somebody else. */
  | { readonly _tag: "Told"; readonly changed: readonly PantryItemChange[] }

export const emptyPantry = <E>(): PantryState<E> => ({
  items: { _tag: "Loading" },
  waiting: new Map(),
  sending: new Map(),
  conflicts: new Map(),
  versions: new Map(),
  report: undefined,
  fresh: new Set(),
  bar: { text: "", status: { _tag: "Idle" } }
})

const versionKey = (itemId: PantryItemId, version: AggregateVersion) => `${itemId}@${String(version)}`

/** The version to write against, following the item through our own writes since `version` was read. */
export const followVersion = (
  versions: ReadonlyMap<string, AggregateVersion>,
  itemId: PantryItemId,
  version: AggregateVersion
): AggregateVersion => {
  const next = versions.get(versionKey(itemId, version))
  return next === undefined ? version : followVersion(versions, itemId, next)
}

const without = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => {
  if (!map.has(key)) return map
  const next = new Map(map)
  next.delete(key)
  return next
}

const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V | undefined): ReadonlyMap<K, V> =>
  value === undefined ? without(map, key) : new Map(map).set(key, value)

const itemsOf = <E>(state: PantryState<E>): readonly PantryItem[] =>
  state.items._tag === "Ready" ? state.items.value : []

/** The items as the Member sees them, taps applied. */
export const shownItems = <E>(state: PantryState<E>): readonly PantryItem[] =>
  itemsOf(state).map((item) => shownItem(shownItem(item, state.sending.get(item.id)), state.waiting.get(item.id)))

const written = <E>(
  state: PantryState<E>,
  { result, taps, pointOut }: Extract<PantryEvent<E>, { readonly _tag: "Written" }>
): PantryState<E> => {
  const versions = new Map(state.versions)
  const fresh = new Set<PantryItemId>()
  for (const change of result.changed) {
    if (change._tag === "Changed")
      versions.set(versionKey(change.after.id, change.before.version), change.after.version)
    if (change._tag !== "Removed" && pointOut) fresh.add(change.after.id)
  }
  // Newer taps on the same item stay on their way.
  const sent = taps !== undefined && state.sending.get(taps.itemId) === taps
  return {
    ...state,
    items: { _tag: "Ready", value: sortPantry(result.items) },
    sending: sent ? without(state.sending, taps.itemId) : state.sending,
    versions,
    fresh
  }
}

export const pantryReducer = <E>(state: PantryState<E>, event: PantryEvent<E>): PantryState<E> => {
  switch (event._tag) {
    case "Read": {
      // A failed read keeps what was already on screen.
      if (event.action._tag === "Failed" && state.items._tag === "Ready") return state
      const action =
        event.action._tag === "Succeeded" ? { ...event.action, value: sortPantry(event.action.value) } : event.action
      return { ...state, items: remoteReducer(state.items, action) }
    }
    case "Tapped": {
      const item = itemsOf(state).find((candidate) => candidate.id === event.itemId)
      if (item === undefined) return state
      const sending = state.sending.get(item.id)
      const base = sending === undefined ? item : { ...shownItem(item, sending), version: sending.version }
      return {
        ...state,
        waiting: withEntry(state.waiting, item.id, tapped(state.waiting.get(item.id), base, event.tap)),
        conflicts: without(state.conflicts, item.id)
      }
    }
    case "Flushed": {
      const taps = state.waiting.get(event.itemId)
      return taps === undefined
        ? state
        : {
            ...state,
            waiting: without(state.waiting, event.itemId),
            sending: new Map(state.sending).set(event.itemId, taps)
          }
    }
    case "Written":
      return written(state, event)
    case "Dropped":
      return {
        ...state,
        waiting: without(state.waiting, event.itemId),
        sending: without(state.sending, event.itemId)
      }
    case "Conflicted":
      return { ...state, conflicts: new Map(state.conflicts).set(event.taps.itemId, event.taps) }
    case "Resent":
      return {
        ...state,
        conflicts: without(state.conflicts, event.taps.itemId),
        sending: new Map(state.sending).set(event.taps.itemId, event.taps)
      }
    case "Dismissed":
      return { ...state, conflicts: without(state.conflicts, event.itemId) }
    case "Reported":
      return { ...state, report: { id: (state.report?.id ?? 0) + 1, report: event.report } }
    case "Noticed":
      return { ...state, fresh: new Set() }
    case "Typed":
      return { ...state, bar: { ...state.bar, text: event.text } }
    case "Bar":
      return { ...state, bar: event.bar }
    case "Told":
      return {
        ...state,
        fresh: new Set(event.changed.flatMap((change) => (change._tag === "Removed" ? [] : [change.after.id])))
      }
  }
}
