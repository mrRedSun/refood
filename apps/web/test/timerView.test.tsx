// @vitest-environment happy-dom
// The timer's view: of a MealPrep's timers, and of a Recipe's, which are the same view.
import type { MealPrep, PrepProgress, PrepTimer } from "@refood/domain"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LayoutProvider } from "../src/app/layout.tsx"
import { RunProvider } from "../src/api/Run.tsx"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { Cooking } from "./cookingScreen.tsx"
import { fakeApi, renderApp, runOver } from "./harness.tsx"
import { fakeKitchen } from "./kitchen.ts"
import { clock as running, mealPrep, prepId } from "./mealPrepFixtures.ts"
import { prepServer } from "./mealPrepServer.ts"
import { planKitchen } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"
// Loaded before the tests: the router loads a screen on first use, which would count against the first wait.
import "../src/tabs/MealPrepTab.tsx"

const bell = vi.hoisted(() => ({ prime: vi.fn(), ring: vi.fn(), close: vi.fn() }))
vi.mock("../src/features/cooking/chime.ts", () => ({ createChime: () => bell }))

setupViewTests()

const noon = Date.parse("2027-01-03T12:00:00Z")
const minute = 60_000
const clock = { now: noon }

beforeEach(() => {
  clock.now = noon
  bell.ring.mockClear()
  vi.spyOn(Date, "now").mockImplementation(() => clock.now)
})

/** Moves the clock without waiting, and lets the page look at it, as it does when it is shown again. */
const later = (ms: number) => {
  clock.now = noon + ms
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

const vegetables: PrepTimer = { name: "Vegetables", seconds: 1500, where: "Oven", atEnd: "Turn them over" }
const buckwheat: PrepTimer = { name: "Buckwheat", seconds: 3900 }

/** The MealPrep of the fixtures with a timer in three of its steps; the soup's is the second. */
const threeTimers = (): MealPrep["content"] => {
  const { content } = mealPrep()
  const timers = [vegetables, content.steps[1]?.timer, buckwheat]
  return {
    ...content,
    steps: content.steps.map((step, index) => {
      const timer = timers[index]
      return timer === undefined ? step : { ...step, timer }
    })
  }
}

const open = (progress: PrepProgress) => {
  const server = prepServer({ content: threeTimers(), progress })
  const user = userEvent.setup()
  renderApp(`/plan/meal-preps/${prepId}/cook`, { api: fakeApi(server.api), kitchen: planKitchen() })
  return { user, server, told: () => server.state.events.map(({ _tag, step }) => [_tag, step]) }
}

const button = (name: string | RegExp) => screen.findByRole("button", { name })
const missing = (name: string | RegExp) => {
  expect(screen.queryByRole("button", { name })).toBeNull()
}
const step = (title: string) => screen.findByRole("heading", { level: 1, name: title })
const soup = running(1, 2400, noon + 28 * minute)
const two = [running(0, 1500, noon + 12 * minute), soup]

describe.each([
  ["a phone", false],
  ["a computer", true]
])("a MealPrep's timers on %s", (_, desktop) => {
  const view = () => screen.findByRole(desktop ? "complementary" : "dialog", { name: /^Timers?$/u })
  const noView = () => {
    expect(screen.queryByRole(desktop ? "complementary" : "dialog", { name: /^Timers?$/u })).toBeNull()
  }
  const time = async () =>
    within(within(await view()).getAllByRole("group")[0] ?? document.body).getByRole("timer").textContent

  beforeEach(() => {
    mediaQueries({ desktop })
  })

  it("start with the step, which is done by that", async () => {
    const { user, told } = open({ done: [0], timers: [] })
    await step("Start the soup")
    const start = await button("Start timer")
    const described = document.getElementById(start.getAttribute("aria-describedby") ?? "")
    expect(described?.textContent).toBe("SoupLarge pot40:00")
    await user.click(start)
    await step("Bread the cutlets")
    expect((await button(/^Soup: change the timer/u)).textContent).toContain("40:00")
    await waitFor(() => {
      expect(told()).toEqual([
        ["TimerStarted", 1],
        ["StepDone", 1]
      ])
    })
  })

  it("are passed by, and started later from their step", async () => {
    const { user, told } = open({ done: [0], timers: [] })
    await step("Start the soup")
    await user.click(await button(desktop ? "Go on without a timer" : "No timer"))
    await step("Bread the cutlets")
    missing(/^Soup: change the timer/u)
    await user.click(await button(/^Steps/u))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Start the soup/u }))
    await step("Start the soup")
    expect(await button("Back to step 3")).toBeDefined()
    await user.click(await button("Start timer"))
    await step("Bread the cutlets")
    expect(await button(/^Soup: change the timer, 40:00/u)).toBeDefined()
    await waitFor(() => {
      expect(told()).toEqual([
        ["StepDone", 1],
        ["TimerStarted", 1]
      ])
    })
  })

  it("pause, go on, are set back, and are cancelled", async () => {
    const { user, told } = open({ done: [0, 1], timers: [soup] })
    await user.click(await button(/^Soup: change the timer/u))
    const shown = within(await view())
    expect(shown.getByText("Ready at 12:28", { selector: "p:not([role])" })).toBeDefined()
    expect(shown.getByText("At the end")).toBeDefined()
    missing("Done, clear it")
    await user.click(await button("Pause"))
    later(5 * minute)
    expect(shown.getByText("Paused")).toBeDefined()
    expect(await time()).toBe("28:00")
    await user.click(await button("5 minutes more"))
    await user.click(await button("1 minute less"))
    expect(await time()).toBe("32:00")
    await user.click(await button("Go on"))
    later(6 * minute)
    expect(await time()).toBe("31:00")
    await user.click(await button("Reset to 40 min"))
    expect(await time()).toBe("40:00")
    later(9 * minute)
    expect(await time()).toBe("40:00")
    expect(shown.getByText("Not started")).toBeDefined()
    missing(/^Reset/u)
    await user.click(shown.getByRole("button", { name: "Start timer" }))
    later(10 * minute)
    expect(await time()).toBe("39:00")
    await user.click(await button("Cancel timer"))
    await waitFor(noView)
    missing(/^Soup: change the timer/u)
    await waitFor(() => {
      expect(told().map(([tag]) => tag)).toEqual([
        "TimerPaused",
        "TimerSet",
        "TimerSet",
        "TimerResumed",
        "TimerReset",
        "TimerResumed",
        "TimerStopped"
      ])
    })
    // The step stays done, and offers its timer again.
    await step("Bread the cutlets")
  })

  it("say what to do once the time is up, and take more time or go", async () => {
    const { user } = open({ done: [0, 1], timers: [soup] })
    await user.click(await button(/^Soup: change the timer/u))
    later(29 * minute)
    expect(bell.ring).toHaveBeenCalledTimes(1)
    const shown = within(await view())
    expect(shown.getByText("Time is up")).toBeDefined()
    expect(shown.getByText("Now")).toBeDefined()
    for (const gone of ["Pause", "Cancel timer", "1 minute less"]) missing(gone)
    await user.click(shown.getByRole("button", { name: "1 minute more" }))
    expect(await time()).toBe("1:00")
    later(29.5 * minute)
    later(31 * minute)
    expect(bell.ring).toHaveBeenCalledTimes(2)
    await user.click(shown.getByRole("button", { name: "Done, clear it" }))
    await waitFor(noView)
    missing(/^Soup: change the timer/u)
  })

  it("switch to the one that is tapped, and to the one left", async () => {
    const { user } = open({ done: [0, 1], timers: two })
    await user.click(await button(/^Soup: change the timer/u))
    expect(await time()).toBe("28:00")
    const others = within(screen.getByRole("region", { name: "Other timers" }))
    await user.click(others.getByRole("button", { name: /^Vegetables/u }))
    expect(await time()).toBe("12:00")
    expect(document.activeElement).toBe(within(await view()).getByRole("group", { name: "Vegetables" }))
    await user.click(await button("Cancel timer"))
    expect(await time()).toBe("28:00")
    expect(screen.queryByRole("region", { name: "Other timers" })).toBeNull()
  })

  it("all go at once, after a question", async () => {
    const { user, told } = open({ done: [0, 1], timers: [...two, running(2, 3900, noon + 65 * minute)] })
    await user.click(await button(/^Soup: change the timer/u))
    await user.click(await button("Clear all"))
    const question = within(await screen.findByRole("dialog", { name: "Clear all 3 timers?" }))
    expect(question.getByText(/^Vegetables, Soup and Buckwheat stop counting/u)).toBeDefined()
    await user.click(question.getByRole("button", { name: "Keep them" }))
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Clear all 3 timers?" })).toBeNull()
    })
    expect(told()).toEqual([])
    await user.click(await button("Clear all"))
    await user.click(
      within(await screen.findByRole("dialog", { name: "Clear all 3 timers?" })).getByRole("button", {
        name: "Clear all"
      })
    )
    await waitFor(noView)
    missing(/change the timer/u)
    await waitFor(() => {
      expect(told().map(([tag]) => tag)).toEqual(["TimerStopped", "TimerStopped", "TimerStopped"])
    })
  })

  it("speak when something changes, not as they count", async () => {
    const { user } = open({ done: [0, 1], timers: [soup] })
    await user.click(await button(/^Soup: change the timer/u))
    const spoken = within(await view()).getByRole("status")
    expect(spoken.textContent).toBe("Soup: Ready at 12:28, 28 min left")
    later(5 * minute)
    expect(await time()).toBe("23:00")
    expect(spoken.textContent).toBe("Soup: Ready at 12:28, 28 min left")
    await user.click(await button("Pause"))
    expect(spoken.textContent).toBe("Soup: Paused, 23 min left")
    await user.click(await button("Go on"))
    later(30 * minute)
    expect(spoken.textContent).toBe("Soup: Time is up")
  })
})

it("leaves the step in use beside the panel on a computer, and gives the focus back", async () => {
  mediaQueries({ desktop: true })
  const { user } = open({ done: [0, 1], timers: [soup] })
  const opener = await button(/^Soup: change the timer/u)
  await user.click(opener)
  const panel = await screen.findByRole("complementary", { name: "Timer" })
  expect(document.activeElement).toBe(panel)
  await user.keyboard("{ArrowLeft}")
  await step("Start the soup")
  expect(panel.isConnected).toBe(true)
  await user.keyboard("{Escape}")
  expect(screen.queryByRole("complementary", { name: "Timer" })).toBeNull()
  expect(document.activeElement).toBe(opener)
})

describe.each([
  ["a phone", false],
  ["a computer", true]
])("a Recipe's timers on %s", (_, desktop) => {
  const view = () => screen.findByRole(desktop ? "complementary" : "dialog", { name: /^Timers?$/u })

  const cook = async () => {
    mediaQueries({ desktop })
    const user = userEvent.setup()
    render(
      <RunProvider run={runOver(fakeApi(), fakeKitchen())}>
        <I18nProvider locale="en">
          <LayoutProvider>
            <Cooking now={() => clock.now} chime={() => bell} />
          </LayoutProvider>
        </I18nProvider>
      </RunProvider>
    )
    await user.click(await button("Next step"))
    await user.click(await button("Start timer: 5 min"))
    return user
  }

  it("pause beside the step, and open the same view", async () => {
    const user = await cook()
    later(minute)
    await user.click(await button("Pause"))
    await user.click(await button(/^Step 2: change the timer, 4:00, Paused/u))
    const shown = within(await view())
    await user.click(shown.getByRole("button", { name: "5 minutes more" }))
    expect(shown.getByRole("timer").textContent).toBe("9:00")
    await user.click(shown.getByRole("button", { name: "Reset to 5 min" }))
    expect(shown.getByRole("timer").textContent).toBe("5:00")
    await user.click(shown.getByRole("button", { name: "Start timer" }))
    later(2 * minute)
    expect(shown.getByRole("timer").textContent).toBe("4:00")
    await user.click(shown.getByRole("button", { name: "Cancel timer" }))
    expect(await button("Start timer: 5 min")).toBeDefined()
  })

  it("are cleared from any step, one or all", async () => {
    const user = await cook()
    await user.click(await button("Next step"))
    await user.click(await button("Start timer: 2 min"))
    later(6 * minute)
    await user.click(await button(/^Step 2: change the timer, 0:00, Time is up/u))
    await user.click(await button("Clear all"))
    await user.click(
      within(await screen.findByRole("dialog", { name: "Clear both timers?" })).getByRole("button", {
        name: "Clear all"
      })
    )
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /change the timer/u })).toBeNull()
    })
    expect(await button("Start timer: 2 min")).toBeDefined()
  })
})
