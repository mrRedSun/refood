import { expect, type Locator, type Page } from "@playwright/test"
import { Schema } from "effect"

/** The screens every flow runs on: a phone and a desktop. */
export const screens = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 }
} as const

export type ScreenName = keyof typeof screens

/** The four themes a Member can pick in Profile. */
export const themes = ["light", "dark", "pink", "pink-dark"] as const

export type ThemeName = (typeof themes)[number]

// What runs in the page is written as source text: the api's project has Node's types, not the DOM's,
// and the answers are decoded rather than trusted.

const Widths = Schema.Struct({ screen: Schema.Number, page: Schema.Number, widest: Schema.Array(Schema.String) })

const measureWidths = `(() => {
  const screen = document.documentElement.clientWidth
  const widest = [...document.body.querySelectorAll("*")]
    .filter((element) => {
      const style = getComputedStyle(element)
      return element.getBoundingClientRect().right > screen + 1 && style.visibility !== "hidden" && style.display !== "none"
    })
    .slice(0, 3)
    .map((element) => element.outerHTML.slice(0, 160))
  return { screen, page: document.documentElement.scrollWidth, widest }
})()`

/** Fails when the page scrolls sideways: something is wider than the screen. */
export const expectFitsTheScreen = async (page: Page) => {
  const widths = Schema.decodeUnknownSync(Widths)(await page.evaluate(measureWidths))
  expect(widths.page, `the page is wider than the screen; too wide: ${widths.widest.join(" | ")}`).toBeLessThanOrEqual(
    widths.screen
  )
}

/**
 * The little of the DOM the cover check uses. The api's project has Node's types, not the DOM's, so
 * the function that runs in the page says what it reads.
 */
interface Probed {
  readonly tagName: string
  readonly textContent: string | null
  readonly ownerDocument: { readonly elementFromPoint: (x: number, y: number) => Probed | null }
  readonly getBoundingClientRect: () => { left: number; top: number; width: number; height: number }
  readonly contains: (other: Probed) => boolean
  readonly getAttribute: (name: string) => string | null
}

/** Runs in the page: null when `element` is on top at its middle, or what covers it. */
const findCover = (element: Probed): string | null => {
  const box = element.getBoundingClientRect()
  const onTop = element.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  if (onTop === null) return "nothing: the middle of it is off the screen"
  if (element === onTop || element.contains(onTop) || onTop.contains(element)) return null
  const label = (onTop.getAttribute("aria-label") ?? onTop.textContent ?? "").trim().slice(0, 60)
  return `<${onTop.tagName.toLowerCase()}> ${label}`
}

/**
 * What sits on top of the middle of `target`: null when nothing does, so it is there to press, or
 * a description of the element that covers it.
 */
const coverOf = (target: Locator) => target.evaluate(findCover)

/**
 * How long something may still cover the next button after a step. A sheet or notice that has just
 * closed fades away over the page for a moment, and a person waits for it too. What stays longer is
 * a fault, and fails.
 */
const coverGoneWithin = 2_000

/** Waits until nothing covers the middle of `target`, and fails naming what still does. */
const expectUncovered = (target: Locator) =>
  expect(async () => {
    const cover = await coverOf(target)
    expect(cover, `${target.toString()} is covered by ${cover ?? ""}`).toBeNull()
  }).toPass({ timeout: coverGoneWithin, intervals: [50, 100, 200] })

/**
 * Presses `target` as a person would, after checking that they could: it is in view, and nothing,
 * such as a tab bar, a sheet or a toast, covers the point they would touch.
 */
export const press = async (target: Locator) => {
  await expect(target).toBeVisible()
  await target.scrollIntoViewIfNeeded()
  await expectUncovered(target)
  await target.click({ trial: true })
  await target.click()
}

/** Checks the screen after a step: it fits, and whatever the Member is to press next is not covered. */
export const expectUsable = async (page: Page, next?: Locator) => {
  await expectFitsTheScreen(page)
  if (next !== undefined) {
    await expect(next).toBeVisible()
    await next.scrollIntoViewIfNeeded()
    await expectUncovered(next)
  }
}
