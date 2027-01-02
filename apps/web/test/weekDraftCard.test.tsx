// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { AgentCheckpointId, ChatHistoryMessage, WeekDraftStale } from "@refood/domain"
import { DateTime, Effect, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeKitchen } from "./kitchen.ts"
import { planIds, weekView } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)("88888888-1111-4222-8333-444444444445")
const suggestion = "5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f80"
const week = "5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f81"

const draft = {
  weekStart: "2027-01-04",
  entries: [
    {
      day: 0,
      meal: "dinner",
      eatenBy: { _tag: "Everyone" },
      dish: { _tag: "Saved", recipeId: planIds.recipe, title: "Borshch" }
    },
    {
      day: 1,
      meal: "lunch",
      eatenBy: { _tag: "Everyone" },
      dish: { _tag: "Suggested", cardId: suggestion, title: "Syrnyky" }
    },
    { day: 2, meal: "lunch", eatenBy: { _tag: "Everyone" }, dish: { _tag: "Note", text: "Leftovers of the borshch" } }
  ]
}

const messages: WebApiShape["messages"] = () =>
  Effect.succeed([
    Schema.decodeUnknownSync(ChatHistoryMessage)({
      author: "agent",
      text: "Here is a week.",
      at: "2027-01-02T09:00:00.000Z",
      holdsImported: false,
      photos: [],
      cards: [{ id: week, card: { _tag: "WeekDraft", draft, applied: null } }],
      changes: []
    })
  ])

const open = (applyWeekDraft: WebApiShape["applyWeekDraft"]) =>
  renderApp(`/chat?thread=${planIds.thread}`, {
    api: fakeApi({
      messages,
      applyWeekDraft,
      // Monday's dinner already holds a dish.
      week: (weekStart) => Effect.succeed(weekView(weekStart, { planned: true }))
    }),
    kitchen: fakeKitchen({ recipes: {} })
  })

const card = () => screen.findByRole("region", { name: "A week from the chef" })

describe("a week from the chef", () => {
  it("fills the week with what the Member kept, and says what became of the meals already planned", async () => {
    const user = userEvent.setup()
    const applyWeekDraft = vi.fn<WebApiShape["applyWeekDraft"]>(() =>
      Effect.succeed({ at: DateTime.makeUnsafe("2027-01-02T09:05:00.000Z"), checkpointId, saved: 1, planned: 1 })
    )
    open(applyWeekDraft)
    const region = await card()
    expect(within(region).getByText("Leftovers of the borshch")).toBeDefined()
    // The short text has nothing to plan, so it has no switch.
    expect(within(region).queryByRole("checkbox", { name: "Include Leftovers of the borshch" })).toBeNull()
    expect(await within(region).findByText(/These meals already have a dish/u)).toBeDefined()

    await user.click(within(region).getByRole("checkbox", { name: "Include Borshch" }))
    // Left out, Monday's dinner is no longer in the way.
    await waitFor(() => {
      expect(within(region).queryByText(/These meals already have a dish/u)).toBeNull()
    })
    await user.click(within(region).getByRole("button", { name: "Save Recipes and fill the week" }))
    expect(applyWeekDraft).toHaveBeenCalledWith(week, { leftOut: [0], taken: "keep" })
    expect(await within(region).findByText("Saved 1 Recipe and planned 1 dish.")).toBeDefined()
    expect(within(region).getByRole("button", { name: "Undo" })).toBeDefined()
  })

  it("asks to keep or replace a meal that is planned, and says when a Recipe of the week is gone", async () => {
    const user = userEvent.setup()
    const applyWeekDraft = vi.fn<WebApiShape["applyWeekDraft"]>(() => Effect.fail(new WeekDraftStale()))
    open(applyWeekDraft)
    const region = await card()
    await user.click(await within(region).findByRole("radio", { name: "Replace with these" }))
    await user.click(within(region).getByRole("button", { name: "Save Recipes and fill the week" }))
    expect(applyWeekDraft).toHaveBeenCalledWith(week, { leftOut: [], taken: "replace" })
    expect((await within(region).findByRole("alert")).textContent).toBe(
      "A Recipe or person of this week is gone. Ask the chef for the week again."
    )
  })
})
