import { useSyncExternalStore } from "react"
import { reducedTransition, springs, type SpringName } from "./springs.ts"

const query = "(prefers-reduced-motion: reduce)"

const mediaQuery = (): MediaQueryList | undefined =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : undefined

const subscribe = (onChange: () => void): (() => void) => {
  const list = mediaQuery()
  if (list === undefined) return () => undefined
  list.addEventListener("change", onChange)
  return () => {
    list.removeEventListener("change", onChange)
  }
}

const getSnapshot = (): boolean => mediaQuery()?.matches ?? false

/** Whether the Member's system asks for reduced motion, following changes live. */
export const usePrefersReducedMotion = (): boolean => useSyncExternalStore(subscribe, getSnapshot, () => false)

/** The named spring, or the reduced-motion fade when the Member asks for less motion. */
export const useSpring = (name: SpringName) => {
  const reduced = usePrefersReducedMotion()
  return { reduced, transition: reduced ? reducedTransition : springs[name] }
}
