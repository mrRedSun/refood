// @vitest-environment happy-dom
import { screen } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { renderApp } from "./harness.tsx"
import { fakeKitchen } from "./kitchen.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

describe("routing", () => {
  it("opens on Chat", async () => {
    const { router } = renderApp("/")
    expect(await screen.findByRole("heading", { name: "Chef" })).toBeDefined()
    expect(router.state.location.pathname).toBe("/chat")
  })

  it("keeps the tab in the URL as the Member moves between tabs", async () => {
    const user = userEvent.setup()
    const { router } = renderApp("/chat", { kitchen: fakeKitchen({ recipes: { list: () => Effect.succeed([]) } }) })
    const nav = await screen.findByRole("navigation", { name: "Main sections" })
    expect(screen.getByRole("button", { name: "Chat" }).getAttribute("aria-current")).toBe("page")

    await user.click(screen.getByRole("button", { name: "Recipes" }))
    expect(await screen.findByText("No recipes yet")).toBeDefined()
    expect(router.state.location.pathname).toBe("/recipes")

    await user.click(screen.getByRole("button", { name: "Plan" }))
    expect(await screen.findByText("Nothing planned yet")).toBeDefined()
    expect(router.state.location.pathname).toBe("/plan")

    await user.click(screen.getByRole("button", { name: "Profile" }))
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeDefined()
    expect(router.state.location.pathname).toBe("/profile")
    expect(screen.getByRole("button", { name: "Profile" }).getAttribute("aria-current")).toBe("page")
    expect(nav).toBeDefined()

    router.history.back()
    expect(await screen.findByText("Nothing planned yet")).toBeDefined()
  })

  it("opens a shared link on its tab", async () => {
    renderApp("/plan")
    expect(await screen.findByRole("heading", { name: "This week" })).toBeDefined()
  })

  it("sends an unknown path to Chat", async () => {
    const { router } = renderApp("/nowhere")
    expect(await screen.findByRole("heading", { name: "Chef" })).toBeDefined()
    expect(router.state.location.pathname).toBe("/chat")
  })

  it("still moves between tabs with reduced motion", async () => {
    mediaQueries({ reducedMotion: true })
    const user = userEvent.setup()
    renderApp("/chat")
    await user.click(await screen.findByRole("button", { name: "Plan" }))
    expect(await screen.findByRole("heading", { name: "This week" })).toBeDefined()
  })
})
