// @vitest-environment happy-dom
// Every place of the app that keeps a timer tells the server when it ends, and when it was moved.
import { MealSlot, MemberId, type TimerEnd, type TimerReport } from "@refood/domain"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { DateTime, Effect, Schema } from "effect"
import { useEffect } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { RunProvider } from "../src/api/Run.tsx"
import { TimerReportsProvider, useTimerStore } from "../src/features/timerReports/TimerReports.tsx"
import { SessionProvider, useSession } from "../src/session/Session.tsx"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp, runOver } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { clock as running, prepId } from "./mealPrepFixtures.ts"
import { prepServer } from "./mealPrepServer.ts"
import { planIds, planKitchen, weekView } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"
// Loaded before the tests: the router loads a screen on first use, which would count against the first wait.
import "../src/tabs/MealPrepTab.tsx"
import "../src/tabs/PlanTab.tsx"
import "../src/tabs/RecipesTab.tsx"

const bell = vi.hoisted(() => ({ prime: vi.fn(), ring: vi.fn(), close: vi.fn() }))
vi.mock("../src/features/cooking/chime.ts", () => ({ createChime: () => bell }))

setupViewTests()

const other = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0dffff")
const now = Date.parse("2027-01-06T12:00:00Z")
const clock = { now }
beforeEach(() => {
  clock.now = now
  vi.spyOn(Date, "now").mockImplementation(() => clock.now)
})

/** A server that sends notifications, and what it was told of timers. */
const server = (over: Partial<WebApiShape> = {}) => {
  const reports: TimerReport[] = []
  const rang: TimerEnd[] = []
  const api = fakeApi({
    pushAvailability: Effect.succeed({ _tag: "On", publicKey: "server-key" }),
    reportTimers: (report) =>
      Effect.sync(() => {
        reports.push(report)
      }),
    timerRang: (end) =>
      Effect.sync(() => {
        rang.push(end)
      }),
    ...over
  })
  const last = () => {
    const report = reports.at(-1)
    return report?.timers.map(({ endsAt, ...timer }) => ({
      ...timer,
      source: report.source,
      seconds: (DateTime.toEpochMillis(endsAt) - clock.now) / 1000
    }))
  }
  return { api, reports, rang, last }
}

const button = (name: string | RegExp) => screen.findByRole("button", { name })

describe("the server is told of a timer", () => {
  it("of the cooking in progress, until it is paused or the cooking ends", async () => {
    const { api, last, reports } = server()
    const user = userEvent.setup()
    renderApp(`/recipes/${recipeIds.syrnyky}/cook`, { api, kitchen: fakeKitchen() })
    await user.click(await button("Next step"))
    await user.click(await button("Start a timer for 5 min"))
    await waitFor(() => {
      expect(last()).toMatchObject([{ source: "cooking", seconds: 300, cue: "Fry for 5 minutes on each side." }])
    })
    expect(last()?.[0]?.dish).not.toBe("")
    expect(last()?.[0]?.path).toMatch(new RegExp(`^/recipes/${recipeIds.syrnyky}/cook\\?servings=\\d+&lang=en$`, "u"))
    clock.now = now + 60_000
    await user.click(await button("Pause"))
    await waitFor(() => {
      expect(last()).toEqual([])
    })
    await user.click(await button("Go on"))
    await waitFor(() => {
      expect(last()).toMatchObject([{ seconds: 240 }])
    })
    await user.click(await button("End cooking"))
    const asked = await screen.findByRole("dialog", { name: "End cooking?" })
    await user.click(within(asked).getByRole("button", { name: "End cooking" }))
    await waitFor(() => {
      expect(last()).toEqual([])
    })
    expect(reports).toHaveLength(4)
  })

  it("of a Recipe read on its page", async () => {
    const { api, last } = server()
    const user = userEvent.setup()
    renderApp(`/recipes/${recipeIds.syrnyky}`, { api, kitchen: fakeKitchen() })
    await user.click(await button("Start a timer for 2 min"))
    await waitFor(() => {
      expect(last()).toMatchObject([{ seconds: 120, cue: "Rest before serving." }])
    })
    expect(last()?.[0]?.source).toMatch(/^recipe-/u)
    expect(last()?.[0]?.dish).not.toBe("")
  })

  it("of a meal being finished, and not that it rang once the guide is left", async () => {
    const week: WebApiShape["week"] = (weekStart) => {
      const view = weekView(weekStart, { planned: true })
      const [planned] = view.slots
      if (planned === undefined) throw new Error("the fixture plans a dish")
      const slot = Schema.decodeUnknownSync(MealSlot)({
        ...Schema.encodeSync(MealSlot)(planned.slot),
        eaten: false,
        state: {
          _tag: "Prepped",
          steps: [{ text: "Bake it until golden.", timerSeconds: 1500 }],
          revisionId: planIds.revision,
          origin: "chef"
        }
      })
      return Effect.succeed({ ...view, slots: [{ ...planned, slot }] })
    }
    const { api, last, reports } = server({ week })
    const user = userEvent.setup()
    renderApp(`/plan?week=2027-01-04&finish=${planIds.slot}`, { api, kitchen: planKitchen() })
    await user.click(await button("Start a timer for 25 min"))
    await waitFor(() => {
      expect(last()).toMatchObject([
        { source: `finishing-${planIds.slot}`, seconds: 1500, dish: "Borshch", cue: "Bake it until golden." }
      ])
    })
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(reports).toHaveLength(1)
  })

  it("of a MealPrep only that it rang, as the server holds that timer itself", async () => {
    const prep = prepServer({ progress: { done: [0, 1], timers: [running(1, 2400, now)] } })
    const { api, rang, reports } = server(prep.api)
    renderApp(`/plan/meal-preps/${prepId}/cook`, { api, kitchen: planKitchen() })
    await waitFor(() => {
      expect(rang).toMatchObject([{ _tag: "MealPrep", mealPrepId: prepId }])
    })
    expect(reports).toEqual([])
  })
})

it("tells a server without a key nothing, and the timer runs as before", async () => {
  const { api, reports } = server({ pushAvailability: Effect.succeed({ _tag: "Off" }) })
  const user = userEvent.setup()
  renderApp(`/recipes/${recipeIds.syrnyky}/cook`, { api, kitchen: fakeKitchen() })
  await user.click(await button("Next step"))
  await user.click(await button("Start a timer for 5 min"))
  await button("Pause")
  cleanup()
  expect(reports).toEqual([])
})

it("starts with no timers for another Member on the same page", async () => {
  const seen: { retry: () => void; store: ReturnType<typeof useTimerStore> | undefined } = {
    retry: () => undefined,
    store: undefined
  }
  const Probe = () => {
    const { retry, view } = useSession()
    const store = useTimerStore()
    useEffect(() => {
      seen.retry = retry
      seen.store = store
    })
    return <p>{view._tag === "SignedIn" ? view.member.id : "nobody"}</p>
  }
  const who = { id: marta.id }
  const api = fakeApi({ me: Effect.sync(() => ({ ...marta, id: who.id })) })
  render(
    <RunProvider run={runOver(api)}>
      <SessionProvider>
        <TimerReportsProvider>
          <Probe />
        </TimerReportsProvider>
      </SessionProvider>
    </RunProvider>
  )
  const before = seen.store
  await screen.findByText(marta.id)
  // Who it is was read only now, so what was started meanwhile is theirs.
  expect(seen.store).toBe(before)
  before?.put("cooking", { _tag: "Own", timers: [], rings: true })
  who.id = other
  act(() => {
    seen.retry()
  })
  await screen.findByText(other)
  expect(seen.store?.places().size).toBe(0)
})
