import { useState } from "react"

/**
 * True from a pointer going down until its click is through, for a view that is about to replace what
 * is being pressed: the press would end on a button that is gone, and nothing would happen.
 */
export const useHeldPress = (): readonly [held: boolean, hold: () => void] => {
  const [held, setHeld] = useState(false)
  const hold = () => {
    setHeld(true)
    const release = () => {
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
      // The click follows the release, so the swap waits for the next task.
      setTimeout(() => {
        setHeld(false)
      })
    }
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
  }
  return [held, hold]
}
