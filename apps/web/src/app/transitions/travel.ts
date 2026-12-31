import type { ChatThreadId, RecipeId } from "@refood/domain"

/**
 * The card a Recipe was opened from. Only it carries the names of a View Transition, so they stay
 * unique, and going back puts it where it was on screen.
 */
export interface Origin {
  readonly key: string
  /** The list it lies on, with its search. */
  readonly href: string
  /** How far below the top of the window it was. */
  readonly top: number
  /** Set where a chat card opened a saved Recipe's page, whose way back then leads to that chat. */
  readonly saved: SavedFromChat | undefined
}

export interface SavedFromChat {
  readonly recipeId: RecipeId
  readonly threadId: ChatThreadId
}

const mark = "data-travel"

let origin: Origin | undefined

/** Marks `card` as the one being left, before the screen changes. */
export const leaveFrom = (key: string, href: string, card: Element, saved?: SavedFromChat) => {
  for (const marked of document.querySelectorAll(`[${mark}]`)) marked.removeAttribute(mark)
  card.setAttribute(mark, "")
  origin = { key, href, top: card.getBoundingClientRect().top, saved }
}

/** The mark for a card rendered again, so the way back finds it. */
export const travelMark = (key: string): "" | undefined => (origin?.key === key ? "" : undefined)

export const travelOrigin = (): Origin | undefined => origin

export const forgetOrigin = () => {
  origin = undefined
}

/** The nearest box that scrolls `element`, or none where the window does. */
const scrollerOf = (element: Element): Element | undefined => {
  for (let box = element.parentElement; box !== null && box !== document.body; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box)
    if ((overflowY === "auto" || overflowY === "scroll") && box.scrollHeight > box.clientHeight) return box
  }
  return undefined
}

/** Back on the origin's list, scrolls until its card is where it was pressed. */
export const returnTo = (href: string) => {
  if (origin?.href !== href) return
  const card = document.querySelector(`[${mark}]`)
  if (card === null) return
  const by = card.getBoundingClientRect().top - origin.top
  const scroller = scrollerOf(card)
  if (scroller === undefined) window.scrollBy(0, by)
  else scroller.scrollTop += by
}
