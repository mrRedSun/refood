import { useEffect, useState } from "react"
import { nextFrame, transitionAnimations } from "./running.ts"

/** Resolves once the View Transition on screen, if there is one, has finished moving. */
const transitionEnd = async () => {
  // Rendering is held while a transition takes its pictures; two frames on, its animations exist.
  await nextFrame()
  await nextFrame()
  await Promise.allSettled(transitionAnimations().map(({ finished }) => finished))
}

/**
 * False from the mount until the transition that brought the view has ended. A browser drops a
 * transition whose elements are replaced under it, so a view waits for this before swapping them.
 */
export const useSettled = (): boolean => {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    let gone = false
    void transitionEnd().then(() => {
      if (!gone) setSettled(true)
    })
    return () => {
      gone = true
    }
  }, [])
  return settled
}
