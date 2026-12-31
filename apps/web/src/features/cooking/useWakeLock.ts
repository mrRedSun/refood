import { useEffect, useState } from "react"

export type WakeState = "pending" | "held" | "unsupported" | "denied"

/**
 * Keeps the screen on while the view is mounted. The browser drops the lock when the page is hidden,
 * so it is asked for again each time the page becomes visible, and released on the way out.
 */
export const useWakeLock = (): WakeState => {
  const [state, setState] = useState<WakeState>(() => ("wakeLock" in navigator ? "pending" : "unsupported"))

  useEffect(() => {
    if (!("wakeLock" in navigator)) return
    let gone = false
    let sentinel: WakeLockSentinel | undefined
    let asking = false

    const onRelease = () => {
      if (!gone) setState("pending")
    }

    const acquire = () => {
      if (asking || document.visibilityState !== "visible") return
      if (sentinel !== undefined && !sentinel.released) return
      asking = true
      navigator.wakeLock.request("screen").then(
        (lock) => {
          asking = false
          if (gone) {
            void lock.release()
            return
          }
          sentinel = lock
          lock.addEventListener("release", onRelease, { once: true })
          setState("held")
        },
        () => {
          asking = false
          if (!gone) setState("denied")
        }
      )
    }

    acquire()
    document.addEventListener("visibilitychange", acquire)
    return () => {
      gone = true
      document.removeEventListener("visibilitychange", acquire)
      sentinel?.removeEventListener("release", onRelease)
      void sentinel?.release()
    }
  }, [])

  return state
}
