import { cleanup } from "@testing-library/react"
import { MotionGlobalConfig } from "motion/react"
import { afterEach, beforeEach, expect, vi } from "vitest"

// As in packages/ui: happy-dom's Web Animations reject when cancelled, so motion uses its frame loop.
Reflect.deleteProperty(Element.prototype, "animate")

/** Answers media queries: reduced motion and a dark system scheme, each on or off. */
export const mediaQueries = (answers: { readonly reducedMotion?: boolean; readonly dark?: boolean } = {}) => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
    const list: MediaQueryList = Object.assign(new EventTarget(), {
      matches:
        (answers.reducedMotion === true && query.includes("prefers-reduced-motion: reduce")) ||
        (answers.dark === true && query.includes("prefers-color-scheme: dark")),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined
    })
    return list
  })
}

/** View tests: animations finish at once, and the page starts from a clean document. */
export const setupViewTests = () => {
  beforeEach(() => {
    MotionGlobalConfig.skipAnimations = true
    mediaQueries()
  })
  afterEach(() => {
    // The api's Content-Security-Policy blocks inline styles, so no view may add a <style>.
    const inlineStyles = document.querySelectorAll("style").length
    cleanup()
    vi.restoreAllMocks()
    MotionGlobalConfig.skipAnimations = false
    delete document.documentElement.dataset["theme"]
    expect(inlineStyles, "inline <style> elements").toBe(0)
  })
}
