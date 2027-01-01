import { describe, expect, it } from "vitest"
import { tabFromPath } from "../src/app/tabs.ts"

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
