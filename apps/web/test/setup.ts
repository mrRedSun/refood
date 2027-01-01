import { cleanup } from "@testing-library/react"
import { MotionGlobalConfig } from "motion/react"
import { afterEach, beforeEach, expect, vi } from "vitest"
import { desktopQuery, roomyQuery } from "../src/app/layout.tsx"

// As in packages/ui: happy-dom's Web Animations reject when cancelled, so motion uses its frame loop.
Reflect.deleteProperty(Element.prototype, "animate")

/**
 * Answers media queries: reduced motion, a dark system scheme and a laptop window with a mouse, each on
 * or off. A test sees the phone layout unless it asks for `desktop`.
 */
export const mediaQueries = (
  answers: { readonly reducedMotion?: boolean; readonly dark?: boolean; readonly desktop?: boolean } = {}
) => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
    const list: MediaQueryList = Object.assign(new EventTarget(), {
      matches:
        (answers.reducedMotion === true && query.includes("prefers-reduced-motion: reduce")) ||
        (answers.dark === true && query.includes("prefers-color-scheme: dark")) ||
        (answers.desktop === true && [desktopQuery, roomyQuery, "(pointer: fine)"].includes(query)) ||
        // A phone is held and touched.
        (answers.desktop !== true && ["(pointer: coarse)", "(any-pointer: coarse)"].includes(query)),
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
    // An unfinished CookingSession is kept on the device, and one test must not resume another's.
    window.localStorage.clear()
    MotionGlobalConfig.skipAnimations = false
    delete document.documentElement.dataset["theme"]
    delete document.documentElement.dataset["density"]
    expect(inlineStyles, "inline <style> elements").toBe(0)
  })
}
