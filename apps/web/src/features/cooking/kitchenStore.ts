// The cooking in progress, held above the screens and written to this device on every change. A browser
// that refuses storage (private modes, full quota) throws; the cooking then lives only as long as the
// page, which is no error. Each Member has a slot of their own, so one never sees another's.
import type { MemberId } from "@refood/domain"
import { Option } from "effect"
import { kitchenReducer, type InProgress, type KitchenEvent } from "./model/kitchen.ts"
import { encodeCooking, restoreCooking } from "./model/stored.ts"

export interface KitchenStore {
  readonly current: () => Option.Option<InProgress>
  readonly dispatch: (event: KitchenEvent) => void
  readonly subscribe: (changed: () => void) => () => void
  /** Takes up what another tab of this device wrote. Returns the way to stop listening. */
  readonly follow: () => () => void
}

export const createKitchenStore = (member: MemberId, now: () => number): KitchenStore => {
  const key = `refood.cooking.${member}`
  const read = (): Option.Option<InProgress> => {
    try {
      return Option.flatMap(Option.fromNullOr(window.localStorage.getItem(key)), (text) => restoreCooking(text, now()))
    } catch {
      return Option.none()
    }
  }
  const write = (cooking: Option.Option<InProgress>): void => {
    try {
      if (Option.isSome(cooking)) window.localStorage.setItem(key, encodeCooking(cooking.value))
      else window.localStorage.removeItem(key)
    } catch {
      // Refused: see above.
    }
  }
  let current = read()
  const listeners = new Set<() => void>()
  const replace = (next: Option.Option<InProgress>) => {
    current = next
    for (const listener of listeners) listener()
  }
  return {
    current: () => current,
    dispatch: (event) => {
      const next = kitchenReducer(current, event)
      if (next === current) return
      write(next)
      replace(next)
    },
    subscribe: (changed) => {
      listeners.add(changed)
      return () => {
        listeners.delete(changed)
      }
    },
    follow: () => {
      const other = (event: StorageEvent) => {
        if (event.key === key) replace(read())
      }
      window.addEventListener("storage", other)
      return () => {
        window.removeEventListener("storage", other)
      }
    }
  }
}
