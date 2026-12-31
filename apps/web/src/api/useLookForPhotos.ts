import { Duration } from "effect"
import { useEffect } from "react"
import { useLatest } from "@refood/ui"

/**
 * When a screen with a Recipe still without a photo reads it again: just after the server's first,
 * second and third later try. A photo found later still shows the next time it is opened.
 */
const lookAfter = ["150 seconds", "8 minutes", "30 minutes"] as const

/** Calls `read` at those times while `waiting` names what lacks a photo; a new name starts over. */
export const useLookForPhotos = (waiting: string, read: () => void): void => {
  const latest = useLatest(read)
  useEffect(() => {
    if (waiting === "") return undefined
    const timers = lookAfter.map((delay) =>
      window.setTimeout(
        () => {
          latest.current()
        },
        Duration.toMillis(Duration.fromInputUnsafe(delay))
      )
    )
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [waiting, latest])
}
