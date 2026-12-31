// @vitest-environment happy-dom
import { act, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const notice = "You're offline. Saving changes and asking the chef need a connection."

const network = (online: boolean) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online)
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"))
  })
}

describe("being offline", () => {
  it("is said while the network is gone, and no longer once it is back", async () => {
    renderApp("/chat")
    await screen.findByRole("textbox", { name: "Message to the chef" })
    expect(screen.queryByText(notice)).toBeNull()
    network(false)
    expect(screen.getByText(notice)).toBeDefined()
    network(true)
    expect(screen.queryByText(notice)).toBeNull()
  })
})
