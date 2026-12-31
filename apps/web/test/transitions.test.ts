// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { moveBetween, type Move, type Place } from "../src/app/transitions/moves.ts"
import { forgetOrigin, leaveFrom, returnTo, travelMark } from "../src/app/transitions/travel.ts"

const at = (pathname: string, thread?: string): Place => ({
  pathname,
  search: thread === undefined ? {} : { thread }
})

describe("the move between two screens", () => {
  it.each<[Place, Place, Move | undefined]>([
    [at("/recipes"), at("/recipes/a"), "open"],
    [at("/chat", "t"), at("/chat/suggestions/t/c"), "open"],
    [at("/recipes/a"), at("/recipes"), "close"],
    [at("/recipes/a"), at("/recipes/a/cook"), "forward"],
    [at("/chat/suggestions/t/c"), at("/recipes/a/cook"), "forward"],
    [at("/recipes/a/cook"), at("/recipes/a"), "back"],
    [at("/chat"), at("/plan"), "tab-next"],
    [at("/profile"), at("/recipes"), "tab-prev"],
    [at("/chat", "one"), at("/chat", "two"), "thread"],
    // The same screen, or a redirect on the way in, does not move.
    [at("/recipes"), at("/recipes"), undefined],
    [at("/chat"), at("/chat", "one"), undefined],
    [at("/chat/suggestions/t/c"), at("/recipes/a"), undefined],
    [at("/recipes/a/cook"), at("/recipes/a/cook"), undefined],
    [at("/"), at("/chat"), undefined]
  ])("from %j to %j", (from, to, move) => {
    expect(moveBetween(from, to)).toBe(move)
  })
})

describe("the way back to a card", () => {
  afterEach(() => {
    forgetOrigin()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  const card = (top: number) => {
    const element = document.body.appendChild(document.createElement("article"))
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 100, 100))
    return element
  }

  it("marks only the pressed card", () => {
    const [first, second] = [card(10), card(200)]
    leaveFrom("first", "/recipes", first)
    leaveFrom("second", "/recipes", second)
    expect(document.querySelectorAll("[data-travel]")).toHaveLength(1)
    expect(travelMark("second")).toBe("")
    expect(travelMark("first")).toBeUndefined()
  })

  it("scrolls the card back to where it was pressed, on its own list only", () => {
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined)
    const pressed = card(300)
    leaveFrom("card", "/recipes", pressed)
    vi.spyOn(pressed, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 700, 100, 100))
    returnTo("/plan")
    expect(scrollBy).not.toHaveBeenCalled()
    returnTo("/recipes")
    expect(scrollBy).toHaveBeenCalledWith(0, 400)
  })
})
