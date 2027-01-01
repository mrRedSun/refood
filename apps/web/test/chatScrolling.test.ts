import { describe, expect, it } from "vitest"
import {
  grewOverEnd,
  remaining,
  scrollsBack,
  travelDistance,
  travelMs,
  watchMargins
} from "../src/features/chat/scrolling.ts"

describe("the movement to the newest message", () => {
  it("is never longer than what is visible, however far the end is", () => {
    expect(travelDistance(0, 9000, 600)).toBe(600)
    expect(travelDistance(8800, 9000, 600)).toBe(200)
    expect(travelDistance(9100, 9000, 600)).toBe(0)
  })

  it("starts at the whole distance, slows down and ends exactly at the end in under half a second", () => {
    expect(remaining(600, 0)).toBe(600)
    expect(remaining(600, travelMs / 2)).toBeLessThan(300)
    expect(remaining(600, travelMs)).toBe(0)
    expect(remaining(600, travelMs * 3)).toBe(0)
    expect(travelMs).toBeLessThanOrEqual(500)
  })
})

describe("showing and hiding", () => {
  it("shows a third of the visible height away, and hides nearer than that", () => {
    // 800 high with 200 taken at the bottom: 600 visible, so 200 away shows and 60 away hides.
    expect(watchMargins(800, 200)).toEqual({ show: 0, hide: -140 })
  })
})

describe("a composer that grows", () => {
  it("takes the view with it only when the end was in view", () => {
    // At the end 500 down; the field then grows a line of 26, and the end moves with it.
    expect(grewOverEnd(500, 526, 26)).toBe(true)
    expect(grewOverEnd(100, 526, 26)).toBe(false)
    expect(grewOverEnd(470, 526, 26)).toBe(false)
  })

  it("moves nothing when it keeps its height or shrinks", () => {
    expect(grewOverEnd(500, 500, 0)).toBe(false)
    expect(grewOverEnd(474, 474, -26)).toBe(false)
  })
})

describe("scrolling back", () => {
  it("is what the keys that go up do", () => {
    for (const key of ["ArrowUp", "PageUp", "Home"]) expect(scrollsBack(key, false)).toBe(true)
    expect(scrollsBack(" ", true)).toBe(true)
    expect(scrollsBack("Tab", true)).toBe(true)
    for (const key of ["ArrowDown", "PageDown", "End", " ", "Tab", "a"]) expect(scrollsBack(key, false)).toBe(false)
  })
})
