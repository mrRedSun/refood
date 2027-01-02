// The timers of this page, above every screen, so that whoever keeps one says so in one place.
import type { Place, Places } from "./model/places.ts"

export interface TimerStore {
  readonly places: () => Places
  /** What runs in one place now, instead of what it held before. */
  readonly put: (source: string, place: Place) => void
  readonly subscribe: (changed: () => void) => () => void
}

export const createTimerStore = (): TimerStore => {
  let places: Places = new Map()
  const listeners = new Set<() => void>()
  return {
    places: () => places,
    put: (source, place) => {
      // Said again at every drawing, so that only a change is passed on.
      if (JSON.stringify(places.get(source)) === JSON.stringify(place)) return
      places = new Map([...places, [source, place]])
      for (const listener of listeners) listener()
    },
    subscribe: (changed) => {
      listeners.add(changed)
      return () => {
        listeners.delete(changed)
      }
    }
  }
}
