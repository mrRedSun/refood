import { describe, expect, it } from "vitest"
import { hasOwnDock, isImmersive, tabFromPath } from "../src/app/tabs.ts"

describe("tabFromPath", () => {
  it("finds the tab of a path and of the paths below it", () => {
    expect(tabFromPath("/chat")).toBe("chat")
    expect(tabFromPath("/recipes")).toBe("recipes")
    expect(tabFromPath("/recipes/abc")).toBe("recipes")
    expect(tabFromPath("/plan")).toBe("plan")
    expect(tabFromPath("/pantry")).toBe("pantry")
    expect(tabFromPath("/profile")).toBe("profile")
  })

  it("does not match a path that only starts with a tab's name", () => {
    expect(tabFromPath("/profiles")).toBe("chat")
    expect(tabFromPath("/")).toBe("chat")
  })
})

describe("the screens of a MealPrep", () => {
  const page = "/plan/meal-preps/0193f0a4-6c1e-7a3b-9f2d-4b8e1c0dac01"
  it("belong to the plan, and fill the screen while food is made or put away", () => {
    expect(tabFromPath(page)).toBe("plan")
    expect([page, `${page}/cook`, `${page}/store`].map(isImmersive)).toEqual([false, true, true])
    expect(["/plan/meal-preps", page].map(hasOwnDock)).toEqual([false, true])
  })
})
