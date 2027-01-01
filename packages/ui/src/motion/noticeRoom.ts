import { spring } from "motion"
import { springs } from "./springs.ts"

/*
 * A notice has room of its own. `--notice-room` on the root says how much, layouts leave that much
 * free, and move with `notice-motion` (`styles.css`), by the spring the notice itself moves with, so
 * both are one movement. Set through the CSSOM, which the content policy allows.
 */

/** The space between the notice and what makes room for it. */
const noticeGap = 8

/** The notice's spring as a CSS duration and easing. */
const motionOf = (): string => String(spring({ keyframes: [0, 1], ...springs.gentle }))

/** Marks content whose end stays in view while the room changes, such as a conversation. */
const holdsEnd = "[data-holds-end]"

/** The box that scrolls `element`: its nearest scrolling ancestor, or the document. */
export const scrollerOf = (element: Element): Element => {
  for (let box = element.parentElement; box !== null; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box)
    if (overflowY === "auto" || overflowY === "scroll") return box
  }
  return document.scrollingElement ?? document.documentElement
}

const isAtEnd = (box: Element): boolean => box.scrollHeight - box.clientHeight - box.scrollTop <= 2

let following: number | undefined

/** Keeps each box at its end, frame by frame until `until`, unless its reader scrolls away. */
const follow = (held: ReadonlyMap<Element, number>, until: number) => {
  const still = new Map<Element, number>()
  for (const [box, left] of held) {
    if (box.scrollTop < left - 1 && !isAtEnd(box)) continue
    box.scrollTop = box.scrollHeight
    still.set(box, box.scrollTop)
  }
  following =
    still.size > 0 && performance.now() < until
      ? window.requestAnimationFrame(() => {
          follow(still, until)
        })
      : undefined
}

/** What takes room at the bottom: a notice, or a card that stays until it is answered. */
export type Room = "--notice-room" | "--card-room"

/** Takes room for something `height` pixels high, or gives all of it back for none. */
export const setRoom = (room: Room, height: number) => {
  const held = new Map(
    [...document.querySelectorAll(holdsEnd)]
      .map(scrollerOf)
      .filter(isAtEnd)
      .map((box) => [box, box.scrollTop])
  )
  const motion = motionOf()
  const { style } = document.documentElement
  style.setProperty("--notice-motion", motion)
  if (height === 0) style.removeProperty(room)
  else style.setProperty(room, `${String(height + noticeGap)}px`)
  if (following !== undefined) window.cancelAnimationFrame(following)
  // The motion begins with "500ms"; two frames more, for where it ends.
  follow(held, performance.now() + Number.parseFloat(motion) + 40)
}
