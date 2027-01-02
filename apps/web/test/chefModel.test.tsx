// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChefNotOnClaude, type ChefModelChoice, type ChefModelSettings } from "@refood/domain"
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const server = { model: "claude-sonnet-5-6", effort: "medium" } as const
const following: ChefModelSettings = { server, chosen: null }

const open = (overrides: Partial<WebApiShape>) => renderApp("/profile", { api: fakeApi(overrides) })

const radio = async (group: "Model" | "Effort", name: string) =>
  within(await screen.findByRole("radiogroup", { name: group })).getByRole("radio", { name })

const checked = (element: HTMLElement) => element.getAttribute("aria-checked") === "true"

/** An api that keeps what is chosen, as the server does. */
const keeping = (start: ChefModelSettings) => {
  const kept = { settings: start }
  const chooseChefModel = vi.fn((choice: ChefModelChoice) =>
    Effect.sync(() => (kept.settings = { ...kept.settings, chosen: choice }))
  )
  const resetChefModel = Effect.sync(() => (kept.settings = { ...kept.settings, chosen: null }))
  return { chefModel: Effect.sync(() => kept.settings), chooseChefModel, resetChefModel, kept }
}

describe("the Chef section in Profile", () => {
  it.each([
    ["the api refuses another Household", {}],
    ["the chef is not Claude", { chefModel: Effect.fail(new ChefNotOnClaude()) }]
  ])("is not there when %s", async (_, overrides) => {
    open(overrides)
    // The row to the notes shows with the same Household; a moment later the settings have been answered too.
    await screen.findByRole("button", { name: /Kitchen notes/u })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText("Chef")).toBeNull()
    expect(screen.queryByRole("radiogroup", { name: "Model" })).toBeNull()
  })

  it("shows what is in force, and what choosing costs", async () => {
    open(keeping(following))
    expect(checked(await radio("Model", "Sonnet 5.6"))).toBe(true)
    expect(checked(await radio("Effort", "Medium"))).toBe(true)
    expect(screen.getByText("Following the server's default.")).toBeTruthy()
    expect(screen.getByText(/use up your Claude plan faster/u)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Use server default" })).toBeNull()
  })

  it("stores an effort without pinning the model, then a model with that effort", async () => {
    const api = keeping(following)
    open(api)
    await userEvent.click(await radio("Effort", "Extra high"))
    expect(api.chooseChefModel).toHaveBeenLastCalledWith({ model: null, effort: "xhigh" })
    await userEvent.click(await radio("Model", "Opus 5.6"))
    await waitFor(() => {
      expect(api.kept.settings.chosen).toEqual({ model: "claude-opus-5-6", effort: "xhigh" })
    })
    expect(checked(await radio("Model", "Opus 5.6"))).toBe(true)
  })

  it("goes back to the server's default", async () => {
    const api = keeping({ server, chosen: { model: "claude-opus-5-6", effort: "high" } })
    open(api)
    expect(await screen.findByText("Server default: Sonnet 5.6, effort Medium")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Use server default" }))
    expect(await screen.findByText("Following the server's default.")).toBeTruthy()
    expect(checked(await radio("Model", "Sonnet 5.6"))).toBe(true)
    expect(api.kept.settings.chosen).toBeNull()
  })

  it("keeps a server model the app does not offer, as it is written", async () => {
    const api = keeping({ server: { model: "claude-from-the-environment", effort: "high" }, chosen: null })
    open(api)
    expect(checked(await radio("Model", "claude-from-the-environment"))).toBe(true)
    await userEvent.click(await radio("Model", "Opus 5.6"))
    await userEvent.click(await radio("Model", "claude-from-the-environment"))
    await waitFor(() => {
      expect(api.kept.settings.chosen).toEqual({ model: null, effort: "high" })
    })
  })

  it("says when a choice was not saved, and shows what the server has", async () => {
    const api = keeping(following)
    open({ ...api, chooseChefModel: () => Effect.fail(new ApiUnavailable({ cause: "down" })) })
    await userEvent.click(await radio("Model", "Opus 5.6"))
    expect(await screen.findByText("Couldn't save the chef's setting. Try again.")).toBeTruthy()
    await waitFor(async () => {
      expect(checked(await radio("Model", "Sonnet 5.6"))).toBe(true)
    })
  })
})
