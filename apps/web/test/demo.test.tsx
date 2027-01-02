// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react"
import { createMemoryHistory } from "@tanstack/react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { App } from "../src/app/App.tsx"
import { createAppRouter } from "../src/app/router.tsx"
import { weekOf } from "../src/features/plan/model/week.ts"
import { serializePreferences } from "../src/preferences/preferences.ts"
import { demoRun } from "./demo/api.ts"
import { demoMessages } from "./demo/household.ts"
import { demoKitchen } from "./demo/recipes.ts"
import { demoNow, scenes } from "./demo/scenes.ts"
import { memoryStore } from "./harness.tsx"
import { mediaQueries, setupViewTests } from "./setup.ts"

// The README pictures (`pnpm readme:assets`) are taken of these scenes in a browser. This checks each one
// still draws its page over the demo's fake server, so a change to the app or the api breaks here first.

setupViewTests()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(demoNow))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("the README demo", () => {
  it.each(scenes)("draws the $name scene", async (scene) => {
    mediaQueries({ desktop: scene.device === "laptop", dark: scene.theme.endsWith("dark") })
    render(
      <App
        run={demoRun(weekOf(new Date()), scene.locale)}
        router={createAppRouter(createMemoryHistory({ initialEntries: [scene.path] }))}
        store={memoryStore(serializePreferences({ theme: scene.theme, locale: scene.locale })).store}
      />
    )
    expect((await screen.findAllByText(scene.waitFor, { exact: false }, { timeout: 5000 })).length).toBeGreaterThan(0)
  })

  it("shows a picture on every suggestion card", () => {
    const cards = demoMessages(weekOf(new Date()), "en").flatMap((message) => message.cards)
    const suggestions = cards.flatMap(({ card }) => (card._tag === "Suggestion" ? [card] : []))
    expect(suggestions.length).toBeGreaterThan(0)
    for (const suggestion of suggestions) expect(suggestion.photo._tag).toBe("Some")
  })

  it("has a picture for every recipe", () => {
    for (const locale of ["en", "uk"] as const) {
      for (const recipe of demoKitchen(locale)) expect(recipe.photo._tag).toBe("Some")
    }
  })
})
