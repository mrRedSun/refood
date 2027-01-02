// @vitest-environment happy-dom
import { MealPrepId, MealPrepNotFound, MealSlotId, PrepStep, type MealPrep, type MealPrepSummary } from "@refood/domain"
import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { DateTime, Effect, Option, Schema } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { weekOf } from "../src/features/plan/model/week.ts"
import { fakeApi, memoryStore, renderApp } from "./harness.tsx"
import { fakeKitchen } from "./kitchen.ts"
import { clock as running, mealPrep, prepId, prepSummary, sunday, wednesday } from "./mealPrepFixtures.ts"
import { prepServer } from "./mealPrepServer.ts"
import { planIds, planKitchen, weekView } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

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

const page = `/plan/meal-preps/${prepId}`
type Server = ReturnType<typeof prepServer>
const open = (path: string, server: Server, kitchen = planKitchen()) => ({
  user: userEvent.setup(),
  ...renderApp(path, { api: fakeApi(server.api), kitchen })
})
const button = (name: string | RegExp) => screen.findByRole("button", { name })
const step = (title: string) => screen.findByRole("heading", { level: 1, name: title })
const later = (ms: number) => {
  clock.now = noon + ms
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

const cookedAll = { done: [0, 1, 2, 3], timers: [] }
const ended: Partial<MealPrep> = {
  archivedAt: Option.some(DateTime.makeUnsafe(noon)),
  finished: [{ dish: 1, cookedOn: sunday, stored: [] }],
  progress: { done: [0, 1], timers: [] }
}

describe.each([
  ["a phone", false],
  ["a laptop", true]
])("a MealPrep on %s", (_, desktop) => {
  beforeEach(() => {
    mediaQueries({ desktop })
  })

  it("is cooked from its page to the end, a step at a time", async () => {
    const server = prepServer()
    const { user, router } = open(page, server)
    expect(await step("Soup and cutlets")).toBeDefined()
    await user.click(await button("Start cooking"))
    expect(await step("Chop the onions")).toBeDefined()
    expect(screen.getByText("Onion")).toBeDefined()
    await user.click(await button(/^Done/u))
    await step("Start the soup")
    // The press that starts the timer also says what comes next.
    await user.click(await button(/^Soup: start 40 min.*Next: Bread the cutlets/u))
    await step("Bread the cutlets")
    expect((await button(/^Soup: change the timer/u)).textContent).toContain("40:00")
    await user.click(await button(/^Done/u))
    await step("Blend the soup")
    expect(screen.getByText(/^Wait for: Soup/u)).toBeDefined()
    await user.click(await button(/^Done.*put it all away/u))
    await step("Put it all away")
    await waitFor(() => {
      expect(server.state.events.map(({ _tag }) => _tag)).toEqual([
        "StepDone",
        "TimerStarted",
        "StepDone",
        "StepDone",
        "StepDone"
      ])
    })
    for (const food of screen.getAllByRole("checkbox")) await user.click(food)
    await user.click(await button(/^Finish meal prep/u))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/plan")
    })
    expect(server.state.finished.map(({ dishes, end }) => [dishes.map(({ dish }) => dish), end])).toEqual([
      [[0, 1], true]
    ])
    expect(await screen.findByText(/Meal prep finished/u)).toBeDefined()
  })

  it("rings above the step, and takes more time", async () => {
    const server = prepServer({ progress: { done: [0, 1], timers: [running(1, 2400, noon + minute)] } })
    const { user } = open(`${page}/cook`, server)
    await step("Bread the cutlets")
    later(2 * minute)
    const alert = await screen.findByText("Take the soup off the heat", { selector: "[role=alert] *" })
    expect(alert).toBeDefined()
    expect(bell.ring).toHaveBeenCalledTimes(1)
    await step("Bread the cutlets")
    await user.click(await button(/^5 more min/u))
    expect((await button(/^Soup: change the timer/u)).textContent).toContain("5:00")
    later(8 * minute)
    await user.click(await button(/^Done: Take the soup/u))
    expect(screen.queryByText("Take the soup off the heat", { selector: "[role=alert] *" })).toBeNull()
    expect(server.state.events.map(({ _tag }) => _tag)).toEqual(["TimerSet", "TimerStopped"])
  })

  it("folds into the pill when left, and opens at the same step", async () => {
    const server = prepServer({ progress: { done: [0, 1], timers: [running(1, 2400, noon + 40 * minute)] } })
    const { user, router } = open(`${page}/cook`, server)
    await step("Bread the cutlets")
    await user.click(await button(/^Leave/u))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/plan")
    })
    await user.click(await button(/Back to/u))
    await step("Bread the cutlets")
    expect(server.state.prep.archivedAt).toBeUndefined()
  })

  it("goes on from another device at the place the server knows", async () => {
    const server = prepServer()
    const { user } = open(`${page}/cook`, server)
    await step("Chop the onions")
    await user.click(await button(/^Done/u))
    await step("Start the soup")
    await waitFor(() => {
      expect(server.state.events).toHaveLength(1)
    })
    cleanup()
    window.localStorage.clear()
    const other = open(page, server)
    await other.user.click(await button("Continue at step 2"))
    await step("Start the soup")
  })

  it("ends early with food not put away, and is continued later", async () => {
    const server = prepServer({ progress: cookedAll })
    const { user, router } = open(`${page}/store`, server)
    const foods = await screen.findAllByRole("checkbox")
    expect(foods).toHaveLength(2)
    const cutlets = screen.getByRole("checkbox", { name: /cutlets/u })
    await user.click(cutlets)
    await user.click(await button(/^Finish meal prep/u))
    const asked = await screen.findByRole("dialog", { name: "Finish without the rest?" })
    expect(asked.textContent).toContain("Lentil soup")
    await user.click(within(asked).getByRole("button", { name: "Finish meal prep" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/plan")
    })
    expect(server.state.finished[0]?.dishes.map(({ dish }) => dish)).toEqual([1])
    expect(await screen.findByText(/^Ended early/u)).toBeDefined()

    await act(() => router.navigate({ to: page }))
    expect(await screen.findByText(/Not made: Lentil soup/u)).toBeDefined()
    await user.click(await button("Put it all away"))
    await step("Put it all away")
    expect(screen.getAllByRole("checkbox")).toHaveLength(1)
  })

  it("starts over after it was ended", async () => {
    const server = prepServer(ended)
    const { user } = open(page, server)
    expect(await button("Continue at step 3")).toBeDefined()
    await user.click(await button("Start over"))
    await user.click(await button("Start cooking"))
    await step("Chop the onions")
  })
})

describe("the steps of a MealPrep", () => {
  it("go back with the button and the keys", async () => {
    const server = prepServer({ progress: { done: [0, 1], timers: [] } })
    const { user } = open(`${page}/cook`, server)
    await step("Bread the cutlets")
    await user.click(await button("Back"))
    await step("Start the soup")
    await user.keyboard("{ArrowLeft}")
    await step("Chop the onions")
    expect((await button("Back")).hasAttribute("disabled")).toBe(true)
    await user.keyboard("{ArrowRight}")
    await step("Start the soup")
  })

  it("can be looked through without losing one's place", async () => {
    const server = prepServer()
    const { user } = open(`${page}/cook`, server)
    await step("Chop the onions")
    await user.click(await button(/^Steps/u))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Bread the cutlets/u }))
    await step("Bread the cutlets")
    await user.click(await button("Back to step 1"))
    await step("Chop the onions")
    expect(server.state.events).toEqual([])
  })

  it("ask the chef about the step on screen", async () => {
    const asked: unknown[] = []
    const kitchen = fakeKitchen({
      chef: {
        askAboutPrep: (question, onText) =>
          Effect.sync(() => {
            asked.push(question)
            onText("Put the cutlets in first.")
          })
      }
    })
    const { user } = open(`${page}/cook`, prepServer(), kitchen)
    await step("Chop the onions")
    await user.click(await button(/^Chef/u))
    await user.click(await button("I am running behind"))
    expect(await screen.findByText("Put the cutlets in first.")).toBeDefined()
    expect(asked).toMatchObject([{ mealPrepId: prepId, step: 0, question: "I am running behind" }])
  })

  it("say so when the phone is offline, and keep going", async () => {
    const server = prepServer()
    const api = { ...server.api, addPrepEvent: () => Effect.fail(new ApiUnavailable({ cause: "offline" })) }
    const { user } = open(`${page}/cook`, { ...server, api })
    await step("Chop the onions")
    await user.click(await button(/^Done/u))
    await step("Start the soup")
    expect(await screen.findByText(/^Offline/u)).toBeDefined()
  })

  describe.each([
    ["en", null],
    ["uk", JSON.stringify({ locale: "uk" })]
  ] as const)("ingredient list in %s", (locale, prefs) => {
    const decodeStep = Schema.decodeUnknownSync(PrepStep)
    const richSteps = [
      decodeStep({
        title: locale === "uk" ? "Підготувати овочі" : "Prepare vegetables",
        actions: [{ text: locale === "uk" ? "Нарізати овочі." : "Chop the vegetables." }],
        minutes: 10,
        dishes: [0, 1],
        uses: [
          {
            food: locale === "uk" ? "Цибуля" : "Onion",
            note: locale === "uk" ? "дрібно нарізана" : "finely chopped",
            dishes: [
              { dish: 0, amount: { quantity: 60, unit: "g" } },
              { dish: 1, amount: { quantity: 0.5, unit: "piece" } }
            ]
          },
          {
            food: locale === "uk" ? "Часник" : "Garlic",
            dishes: [{ dish: 0, amount: { quantity: 15, unit: "g" } }]
          },
          {
            food: locale === "uk" ? "Сіль" : "Salt",
            dishes: [{ dish: 0 }, { dish: 1 }]
          },
          {
            food: locale === "uk" ? "Морква" : "Carrot",
            dishes: [{ dish: 0, amount: { quantity: 260, unit: "g" } }]
          }
        ]
      }),
      decodeStep({
        title: locale === "uk" ? "Зварити соус" : "Make the sauce",
        actions: [{ text: locale === "uk" ? "Збити соус." : "Blend the sauce." }],
        minutes: 5,
        dishes: [0],
        uses: [
          {
            food: locale === "uk" ? "Часник" : "Garlic",
            fromStep: 0,
            dishes: [{ dish: 0 }]
          }
        ]
      }),
      decodeStep({
        title: locale === "uk" ? "Поєднати страви" : "Combine dishes",
        actions: [{ text: locale === "uk" ? "Додати все." : "Add everything." }],
        minutes: 10,
        dishes: [0, 1],
        uses: [
          {
            food: locale === "uk" ? "Цибуля" : "Onion",
            fromStep: 0,
            dishes: [
              { dish: 0, amount: { quantity: 60, unit: "g" } },
              { dish: 1, amount: { quantity: 0.5, unit: "piece" } }
            ]
          },
          {
            food: locale === "uk" ? "Морква" : "Carrot",
            fromStep: 0,
            dishes: [{ dish: 1 }]
          },
          {
            food: locale === "uk" ? "Томатний соус" : "Tomato sauce",
            fromStep: 1,
            dishes: [{ dish: 0 }]
          },
          {
            food: locale === "uk" ? "Пряний соус" : "Herb sauce",
            fromStep: 1,
            dishes: [{ dish: 0 }, { dish: 1 }]
          }
        ]
      })
    ]

    const openRich = (done: readonly number[] = []) => {
      const base = mealPrep()
      const server = prepServer({
        content: { ...base.content, steps: richSteps },
        progress: { done: [...done], timers: [] }
      })
      return {
        server,
        user: userEvent.setup(),
        ...renderApp(`${page}/cook`, {
          api: fakeApi(server.api),
          kitchen: planKitchen(),
          store: memoryStore(prefs).store
        })
      }
    }

    it("shows mixed totals, single-dish label, to taste, and no sub-lines on a single-dish step", async () => {
      openRich([])
      await step(locale === "uk" ? "Підготувати овочі" : "Prepare vegetables")
      expect(screen.getByText(locale === "uk" ? "60 г + 0,5 шт." : "60 g + 0.5 pcs")).toBeDefined()
      expect(
        screen.getAllByText(locale === "uk" ? "Усе для «Lentil soup»" : "All for Lentil soup").length
      ).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(locale === "uk" ? "за смаком" : "to taste").length).toBeGreaterThanOrEqual(1)
      cleanup()

      // Single-dish step: resolves fromStep amount and renders no dish sub-lines under foods.
      openRich([0])
      await step(locale === "uk" ? "Зварити соус" : "Make the sauce")
      expect(screen.getByText(locale === "uk" ? "15 г" : "15 g")).toBeDefined()
      expect(screen.queryByText(locale === "uk" ? /Усе для/u : /All for/u)).toBeNull()
    })

    it("shows fromStep totals, in-all totals, all-of-it/shares, and jumps to the earlier step and back", async () => {
      const { user, server } = openRich([0, 1])
      await step(locale === "uk" ? "Поєднати страви" : "Combine dishes")
      expect(screen.getByText(locale === "uk" ? "60 г + 0,5 шт." : "60 g + 0.5 pcs")).toBeDefined()
      expect(screen.getByText(locale === "uk" ? "усього 260 г" : "260 g in all")).toBeDefined()
      expect(screen.getAllByText(locale === "uk" ? "усе" : "all of it").length).toBeGreaterThanOrEqual(2)
      expect(screen.getAllByText(locale === "uk" ? "частка" : "its share")).toHaveLength(2)

      const [jump] = screen.getAllByRole("button", { name: locale === "uk" ? "з кроку 1" : "from step 1" })
      if (jump === undefined) throw new Error("expected tappable from step 1 button")
      await user.click(jump)
      await step(locale === "uk" ? "Підготувати овочі" : "Prepare vegetables")
      await user.click(await button(locale === "uk" ? "До кроку 3" : "Back to step 3"))
      await step(locale === "uk" ? "Поєднати страви" : "Combine dishes")
      expect(server.state.events).toEqual([])
    })
  })
})

describe("putting food away", () => {
  it("offers another place only after a tap, and says when food would spoil", async () => {
    const server = prepServer({ progress: cookedAll })
    const { user } = open(`${page}/store`, server)
    await screen.findAllByRole("checkbox")
    expect(screen.queryByRole("button", { name: "Keep in the fridge" })).toBeNull()
    await user.click(screen.getByRole("checkbox", { name: /Lentil soup/u }))
    const elsewhere = screen.queryByRole("button", { name: "Keep in the fridge" })
    if (elsewhere === null) throw new Error("the soup keeps in the freezer until its last meal")
    await user.click(elsewhere)
    expect(within(screen.getByRole("region", { name: "Fridge" })).getByText("Lentil soup")).toBeDefined()
    expect(screen.getByText(/It will not keep until the meal/u)).toBeDefined()
  })

  it("names a meal that did not get its food", async () => {
    const server = prepServer(
      { progress: cookedAll },
      { leftOut: [{ dish: 0, slotId: MealSlotId.make(wednesday.slotId), reason: "alreadyMade" }] }
    )
    const { user } = open(`${page}/store`, server)
    for (const food of await screen.findAllByRole("checkbox")) await user.click(food)
    await user.click(await button(/^Finish meal prep/u))
    expect(await screen.findByText(/Lentil soup: a meal was already made/u)).toBeDefined()
  })
})

describe("a MealPrep in the plan", () => {
  it("is opened from the week it is for, and the list from the week's menu", async () => {
    const { user, router } = open("/plan", prepServer())
    const band = await screen.findByRole("region", { name: "Cooking ahead" })
    expect(band.textContent).toContain("2 dishes, for these days:")
    expect(within(band).getByRole("button", { name: "Start cooking" })).toBeDefined()
    await user.click(within(band).getByRole("link", { name: /Soup and cutlets/u }))
    expect(await button("Start cooking")).toBeDefined()
    await act(() => router.navigate({ to: "/plan" }))
    await user.click(await button("More actions for the week"))
    await user.click(await screen.findByRole("menuitem", { name: "Meal prep" }))
    expect(await screen.findByRole("link", { name: /Soup and cutlets/u })).toBeDefined()
  })

  it("tells two meal preps of one day apart by their titles and parts, and names each meal's", async () => {
    const server = prepServer()
    const base = mealPrep()
    const shown = weekOf(new Date(noon))
    const part = (last: string, title: string) => ({
      ...prepSummary({
        id: MealPrepId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0dac${last}`),
        content: { ...base.content, title }
      }),
      meals: [{ slotId: MealSlotId.make(planIds.slot), date: shown, meal: "dinner" as const }]
    })
    const { user } = open("/plan", {
      ...server,
      api: {
        ...server.api,
        week: (weekStart) => Effect.succeed(weekView(weekStart, { planned: true })),
        mealPreps: (status) =>
          Effect.succeed(status === "active" ? [part("11", "Soups"), part("12", "For the freezer")] : [])
      }
    })
    const band = await screen.findByRole("region", { name: "Cooking ahead" })
    expect(within(band).getByText("Soups")).toBeDefined()
    expect(within(band).getByText(/part 1 of 2/u)).toBeDefined()
    expect(within(band).getByRole("link", { name: /For the freezer · part 2 of 2/u })).toBeDefined()
    expect(within(band).getAllByRole("button", { name: "Start cooking" })).toHaveLength(1)
    // The Monday dinner names the first session that makes it, and leads there.
    const [made] = await screen.findAllByRole("link", { name: /^Made ahead today, part 1$/u })
    if (made === undefined) throw new Error("no made-ahead line")
    await user.click(made)
    expect(await button("Start cooking")).toBeDefined()
  })

  describe("the plan on a phone opens", () => {
    // Each element stands 10px below the one before it in the page, so that where the page scrolls to
    // names what it scrolled to.
    const placed = () => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const top = [...document.body.querySelectorAll("*")].indexOf(this) * 10
        return DOMRect.fromRect({ x: 0, y: top, width: 0, height: 0 })
      })
      return vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
    }
    const topOf = (element: Element | null) => element?.getBoundingClientRect().top
    const planned = (preps: (status: "active" | "archived") => readonly MealPrepSummary[]) => {
      const server = prepServer()
      return open("/plan", {
        ...server,
        api: {
          ...server.api,
          week: (weekStart) => Effect.succeed(weekView(weekStart, { planned: true })),
          mealPreps: (status) => Effect.succeed(preps(status))
        }
      })
    }
    const opened = (scroll: ReturnType<typeof placed>) => scroll.mock.calls.at(-1)?.[0]

    it("at the meal prep still to cook, right above today", async () => {
      const scroll = placed()
      planned((status) => (status === "active" ? [prepSummary()] : []))
      const band = (await screen.findByRole("region", { name: "Cooking ahead" })).parentElement
      const today = screen.getAllByRole("region").find((region) => region.previousElementSibling === band)
      expect(today).toBeDefined()
      await waitFor(() => {
        expect(opened(scroll)).toEqual({ top: (topOf(band) ?? 0) - 8, behavior: "instant" })
      })
    })

    it("at today, without a meal prep to cook", async () => {
      const scroll = placed()
      planned(() => [])
      const [today] = await screen.findAllByText("Today", { selector: "section[aria-label] span" })
      await waitFor(() => {
        expect(opened(scroll)).toEqual({
          top: (topOf(today?.closest("section") ?? null) ?? 0) - 8,
          behavior: "instant"
        })
      })
      expect(screen.queryByRole("region", { name: "Cooking ahead" })).toBeNull()
    })
  })

  it("moves to another day", async () => {
    const server = prepServer()
    const { user } = open(page, server)
    await user.click(await button("Move to another day"))
    const day = await screen.findByLabelText("Day you cook")
    await user.clear(day)
    await user.type(day, "2027-01-04")
    await user.click(await button("Move"))
    await waitFor(() => {
      expect(server.state.prep.cookOn).toBe("2027-01-04")
    })
    expect(await screen.findByText(/^Moved: /u)).toBeDefined()
  })

  it("is asked for in the chat, and is listed once it has ended", async () => {
    const { user, router } = open("/plan/meal-preps", prepServer(ended))
    expect(await screen.findByRole("region", { name: "Earlier" })).toBeDefined()
    const [ask] = await screen.findAllByRole("button", { name: "Plan a meal prep" })
    if (ask === undefined) throw new Error("no way to plan one")
    await user.click(ask)
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/chat/u)
    })
    expect(await screen.findByDisplayValue(/^Plan a meal prep for/u)).toBeDefined()
  })

  it("says that it is gone when it was undone", async () => {
    const api = { mealPrep: () => Effect.fail(new MealPrepNotFound()) }
    open(page, { ...prepServer(), api })
    expect(await screen.findByText("This meal prep is gone")).toBeDefined()
  })
})
