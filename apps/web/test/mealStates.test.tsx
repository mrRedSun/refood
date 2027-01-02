// @vitest-environment happy-dom
import { AgentCheckpointId, MealSlot } from "@refood/domain"
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { homeMadeItem } from "./pantryFixtures.ts"
import { planIds, planKitchen, weekView } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

// Only the date is faked, so that "today" is Wednesday and the timers still run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2027, 0, 6, 12))
})
afterEach(() => {
  vi.useRealTimers()
})

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)
const thisWeek = "2027-01-04"
const path = `/plan?week=${thisWeek}`
const today = 2
const dishMenu = "Change Dinner on Wednesday, January 6: Borshch"

const soup = homeMadeItem(1, "Soup", "freezer", 900)
const held = [{ pantryItemId: soup.id, amount: { quantity: 300, unit: "g" } }]
const prepped = {
  _tag: "Prepped",
  steps: [{ text: "Bake it until golden.", timerSeconds: 1500 }],
  revisionId: planIds.revision,
  origin: "chef"
}

/** This week with one dinner of Borshch, as `slot` has it; other weeks are empty. */
const weekWith =
  (slot: Readonly<Record<string, unknown>> = {}): WebApiShape["week"] =>
  (weekStart) => {
    if (weekStart !== thisWeek) return Effect.succeed(weekView(weekStart))
    const view = weekView(weekStart, { planned: true })
    const [planned] = view.slots
    if (planned === undefined) throw new Error("the fixture plans a dish")
    const changed = Schema.decodeUnknownSync(MealSlot)({
      ...Schema.encodeSync(MealSlot)(planned.slot),
      day: today,
      ...slot
    })
    return Effect.succeed({ ...view, slots: [{ ...planned, slot: changed }] })
  }

const marked = () =>
  vi.fn<WebApiShape["markSlot"]>((weekStart) =>
    Effect.map(weekWith()(weekStart), (view) => {
      const [planned] = view.slots
      if (planned === undefined) throw new Error("the fixture plans a dish")
      return { checkpointId, slot: planned.slot }
    })
  )

const open = (overrides: Partial<WebApiShape>, at = path) => {
  const user = userEvent.setup()
  const rendered = renderApp(at, { api: fakeApi(overrides), kitchen: planKitchen() })
  return { user, ...rendered }
}

describe("meal states on the plan", () => {
  it("stays calm in a week with nothing made ahead", async () => {
    open({ week: weekWith() })
    expect(await screen.findByRole("button", { name: "Eaten: Borshch" })).toBeDefined()
    expect(screen.queryByText("Uncooked")).toBeNull()
  })

  it("asks nothing of a past meal nobody marked", async () => {
    open({ week: weekWith({ day: 0 }) })
    expect(await screen.findByRole("button", { name: "Change Dinner on Monday, January 4: Borshch" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Eaten: Borshch" })).toBeNull()
  })

  it("marks today's meal eaten in one tap, and undoes it", async () => {
    const markSlot = marked()
    const undo = vi.fn(() => Effect.succeed({ undoCheckpointId: checkpointId, cart: Option.none() }))
    const { user } = open({ week: weekWith(), markSlot, undo })
    await user.click(await screen.findByRole("button", { name: "Eaten: Borshch" }))
    expect(markSlot).toHaveBeenCalledWith(thisWeek, planIds.slot, { version: 1, eaten: true })
    await user.click(await screen.findByRole("button", { name: "Undo" }))
    expect(undo).toHaveBeenCalledWith(checkpointId)
  })

  it.each([
    ["Uncooked", {}],
    ["Prepped", { state: prepped }],
    ["Cooked", { state: { _tag: "Cooked", reheat: "Warm in a pan.", origin: "chef" } }]
  ])("shows a %s meal beside one made ahead", async (name, slot) => {
    const week = weekWith(slot)
    const withAnother: WebApiShape["week"] = (weekStart) =>
      Effect.map(week(weekStart), (view) => {
        const [planned] = view.slots
        if (planned === undefined) return view
        const ahead = Schema.decodeUnknownSync(MealSlot)({
          ...Schema.encodeSync(MealSlot)(planned.slot),
          id: "4d6f8b0c-2e3a-4c7d-9e1f-000000000002",
          day: 4,
          eaten: false,
          state: { _tag: "Cooked", reheat: null, origin: "chef" }
        })
        return { ...view, slots: [planned, { ...planned, slot: ahead }] }
      })
    open({ week: withAnother })
    expect((await screen.findAllByText(name)).length).toBeGreaterThan(0)
  })

  it("corrects a state by hand", async () => {
    const markSlot = marked()
    const { user } = open({ week: weekWith(), markSlot })
    await user.click(await screen.findByRole("button", { name: dishMenu }))
    await user.click(screen.getByRole("menuitem", { name: "What’s done" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Cooked/u }))
    expect(markSlot).toHaveBeenCalledWith(thisWeek, planIds.slot, {
      version: 1,
      state: { _tag: "Cooked", reheat: Option.none() }
    })
  })

  it("says to take a frozen meal out the day before", async () => {
    open({ week: weekWith({ day: today + 1, reserved: held }), pantry: Effect.succeed([soup]) })
    expect(await screen.findByText("In the freezer: take it out today")).toBeDefined()
  })

  it("finishes a prepped meal from its steps and what the Pantry holds for it", async () => {
    const markSlot = marked()
    const { user, router } = open({
      week: weekWith({ state: prepped, reserved: held }),
      pantry: Effect.succeed([soup]),
      markSlot
    })
    await user.click(await screen.findByRole("button", { name: "Finish Borshch" }))
    const guide = within(await screen.findByRole("dialog"))
    expect(await guide.findByText("300 g · Soup")).toBeDefined()
    expect(guide.getByText(/Bake it until golden/u)).toBeDefined()
    await user.click(guide.getByRole("button", { name: "Eaten" }))
    expect(markSlot).toHaveBeenCalledWith(thisWeek, planIds.slot, { version: 1, eaten: true })
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty("finish")
    })
  })
})

describe.each([
  ["phone", false],
  ["desktop", true]
])("food made at home on a %s", (_name, desktop) => {
  it("is set aside for a planned meal with only reheating left", async () => {
    if (desktop) mediaQueries({ desktop: true })
    const markSlot = marked()
    const { user } = open({ week: weekWith(), pantry: Effect.succeed([soup]), markSlot }, "/pantry")
    await user.click(await screen.findByRole("button", { name: "Open Soup" }))
    await user.click(await screen.findByRole("button", { name: "Use it in a meal" }))
    await user.click(screen.getByRole("radio", { name: /Borshch/u }))
    await user.click(screen.getByRole("checkbox", { name: "Only reheating is left" }))
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => {
      expect(markSlot).toHaveBeenCalledWith(thisWeek, planIds.slot, {
        version: 1,
        reserved: [{ pantryItemId: soup.id, amount: { quantity: 900, unit: "g" } }],
        state: { _tag: "Cooked", reheat: Option.some("Warm in a pan.") }
      })
    })
  })
})
