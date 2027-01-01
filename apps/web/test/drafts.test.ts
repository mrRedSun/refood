import { describe, expect, it } from "vitest"
import { returnedToDraft, takenFromDraft } from "../src/features/chat/drafts.ts"

describe("a message that comes back to the field", () => {
  it("fills an empty one, and goes before what was typed since", () => {
    expect(returnedToDraft("", "Plan dinner")).toBe("Plan dinner")
    expect(returnedToDraft("and lunch", "Plan dinner")).toBe("Plan dinner\nand lunch")
  })

  it("is not put there twice", () => {
    expect(returnedToDraft("Plan dinner ", "Plan dinner")).toBe("Plan dinner")
    expect(returnedToDraft("Plan dinner\nand lunch", "Plan dinner")).toBe("Plan dinner\nand lunch")
  })

  it("leaves what was typed since when it is sent again", () => {
    expect(takenFromDraft(returnedToDraft("and lunch", "Plan dinner"), "Plan dinner")).toBe("and lunch")
    expect(takenFromDraft("Plan dinner\n", "Plan dinner")).toBe("")
    expect(takenFromDraft("half a thought", "Plan dinner")).toBe("half a thought")
  })
})
