// Ticks made without a connection: kept on this device until the api can take them, so a reload in
// a shop with no signal keeps them, and sent in the order they were made once it is back.
import { ShoppingListId, ShoppingListItemId, type ShoppingList } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import type { PlanApiShape } from "../../api/planApi.ts"
import type { PendingTicks } from "./shopping.ts"

export interface ParkedTicks {
  readonly listId: ShoppingListId
  /** In the order they were first made; a later tap on a line only changes its value. */
  readonly ticks: PendingTicks
}

const Stored = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal(1),
    listId: ShoppingListId,
    ticks: Schema.Array(Schema.Tuple([ShoppingListItemId, Schema.Boolean]))
  })
)
const encode = Schema.encodeSync(Stored)
const decode = Schema.decodeUnknownOption(Stored)

export const parkedTicksKey = "refood.shopping.offlineTicks"

export interface TickStore {
  readonly read: () => ParkedTicks | undefined
  readonly write: (parked: ParkedTicks | undefined) => void
}

/** `localStorage`, tolerating a browser that refuses it: the ticks then last as long as the page. */
export const localTickStore = (storage: () => Storage): TickStore => {
  let fallback: ParkedTicks | undefined
  return {
    read: () => {
      try {
        const text = storage().getItem(parkedTicksKey)
        if (text === null) return undefined
        return Option.getOrUndefined(
          decode(text).pipe(Option.map(({ listId, ticks }) => ({ listId, ticks: new Map(ticks) })))
        )
      } catch {
        return fallback
      }
    },
    write: (parked) => {
      fallback = parked
      try {
        if (parked === undefined) storage().removeItem(parkedTicksKey)
        else storage().setItem(parkedTicksKey, encode({ format: 1, listId: parked.listId, ticks: [...parked.ticks] }))
      } catch {
        // Refused: see above.
      }
    }
  }
}

/** Removes the ticks waiting on this device, for signing out. */
export const forgetParkedTicks = (): void => {
  try {
    window.localStorage.removeItem(parkedTicksKey)
  } catch {
    // Refused: nothing was kept.
  }
}

/** Adds a tick. One for another list replaces the old ones, which belong to a list no longer shown. */
export const park = (
  parked: ParkedTicks | undefined,
  listId: ShoppingListId,
  itemId: ShoppingListItemId,
  checked: boolean
): ParkedTicks => ({
  listId,
  ticks: new Map(parked?.listId === listId ? parked.ticks : []).set(itemId, checked)
})

/** What is still to send after `sent` went: ticks made meanwhile, or changed since, stay. */
export const withoutSent = (parked: ParkedTicks | undefined, sent: ParkedTicks): ParkedTicks | undefined => {
  if (parked?.listId !== sent.listId) return parked
  const ticks = new Map([...parked.ticks].filter(([itemId, checked]) => sent.ticks.get(itemId) !== checked))
  return ticks.size === 0 ? undefined : { listId: parked.listId, ticks }
}

export interface Replayed {
  /** False when the list was replaced or removed meanwhile, so the ticks had nowhere to go. */
  readonly sent: boolean
  /** The list the api holds now. */
  readonly list: Option.Option<ShoppingList>
}

/**
 * Sends parked ticks on the list as it is now: a line already as ticked, or removed meanwhile, is
 * skipped, and each write is based on the version the one before it answered. A write that crossed
 * another Member's starts over from a fresh read.
 */
export const sendParked = (
  api: Pick<PlanApiShape, "currentList" | "patchItem">,
  parked: ParkedTicks
): Effect.Effect<
  Replayed,
  Effect.Error<PlanApiShape["currentList"]> | Effect.Error<ReturnType<PlanApiShape["patchItem"]>>
> =>
  Effect.gen(function* () {
    const current = yield* api.currentList
    if (Option.isNone(current) || current.value.id !== parked.listId) return { sent: false, list: current }
    let list = current.value
    for (const [itemId, checked] of parked.ticks) {
      const item = list.items.find((line) => line.id === itemId)
      if (item === undefined || item.checked === checked) continue
      list = yield* api.patchItem(list.id, itemId, { version: list.version, checked }).pipe(
        Effect.map((written) => written.list),
        Effect.catchTag("ShoppingItemNotFound", () => Effect.succeed(list))
      )
    }
    return { sent: true, list: Option.some(list) }
  }).pipe(Effect.retry({ times: 2, while: (error) => error._tag === "RevisionConflict" }))
