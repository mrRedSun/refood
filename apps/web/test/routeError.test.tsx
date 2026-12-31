// @vitest-environment happy-dom
import { screen } from "@testing-library/react"
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

// A tab that fails, as one whose chunk cannot be fetched does.
vi.mock("../src/tabs/PlanTab.tsx", () => ({
  PlanTab: () => {
    throw new Error("Importing a module script failed")
  }
}))

setupViewTests()

describe("a tab that fails to load", () => {
  it.each([
    ["en", "This page didn't open", "Reload", "Main sections"],
    ["uk", "Не вдалося відкрити сторінку", "Перезавантажити", "Основні розділи"]
  ] as const)("says so in %s, with a next step, and keeps the tab bar", async (locale, title, reload, tabBar) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    renderApp("/plan", { api: fakeApi({ me: Effect.succeed({ ...marta, locale }) }) })
    expect(await screen.findByText(title)).toBeDefined()
    expect(screen.getByRole("button", { name: reload })).toBeDefined()
    expect(screen.getByRole("navigation", { name: tabBar })).toBeDefined()
    expect(screen.queryByText("Something went wrong!")).toBeNull()
  })
})
