import { DateTime, Duration, Effect } from "effect"

const window = Duration.hours(1)
const maxAddresses = 10_000

/** A fixed-window limit per address, in memory and bounded. A full table refuses new addresses. */
export const makeRateLimit = (limit: number) => {
  const windows = new Map<string, { count: number; readonly until: DateTime.Utc }>()
  return (address: string): Effect.Effect<boolean> =>
    Effect.map(DateTime.now, (now) => {
      const current = windows.get(address)
      if (current !== undefined && DateTime.isLessThan(now, current.until)) {
        current.count += 1
        return current.count <= limit
      }
      if (windows.size >= maxAddresses) {
        for (const [key, value] of windows) {
          if (!DateTime.isLessThan(now, value.until)) {
            windows.delete(key)
          }
        }
        if (windows.size >= maxAddresses) {
          return false
        }
      }
      windows.set(address, { count: 1, until: DateTime.addDuration(now, window) })
      return true
    })
}
