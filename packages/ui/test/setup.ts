import { cleanup } from "@testing-library/react"
import { MotionGlobalConfig } from "motion/react"
import { afterEach, beforeEach, vi } from "vitest"

// happy-dom's Web Animations reject `finished` when an animation is cancelled, where browsers mark
// that rejection handled; without them motion falls back to its own frame loop, as in older browsers.
Reflect.deleteProperty(Element.prototype, "animate")

/** Answers `prefers-reduced-motion` with `reduce`, or not, for the rest of the test. */
export const prefersReducedMotion = (reduce: boolean) => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
    const list: MediaQueryList = Object.assign(new EventTarget(), {
      matches: reduce && query.includes("prefers-reduced-motion: reduce"),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined
    })
    return list
  })
}

/** Component tests: animations finish at once unless a test turns them back on. */
export const setupComponentTests = () => {
  beforeEach(() => {
    MotionGlobalConfig.skipAnimations = true
    prefersReducedMotion(false)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
    MotionGlobalConfig.skipAnimations = false
  })
}
