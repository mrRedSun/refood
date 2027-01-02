// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RunProvider } from "../src/api/Run.tsx"
import { ChefUnavailable, type ChefApiShape } from "../src/features/cooking/api/ChefApi.ts"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { Cooking } from "./cookingScreen.tsx"
import { marta } from "./fixtures.ts"
import { fakeApi, runOver } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"
import { fakeKitchen, recipeIds, type FakeKitchen } from "./kitchen.ts"

setupViewTests()

const start = new Date("2027-01-04T12:00:00Z").getTime()

const cook = (
  options: {
    readonly kitchen?: FakeKitchen
    readonly locale?: "en" | "uk"
    readonly at?: number
    readonly tryAgainAfter?: readonly number[]
  } = {}
) => {
  const clock = { now: options.at ?? start }
  const chime = { prime: vi.fn(), ring: vi.fn(), close: vi.fn() }
  const onExit = vi.fn()
  const user = userEvent.setup()
  const view = render(
    <RunProvider run={runOver(fakeApi(), fakeKitchen(options.kitchen), options.tryAgainAfter)}>
      <I18nProvider locale={options.locale ?? "en"}>
        <Cooking onExit={onExit} now={() => clock.now} chime={() => chime} />
      </I18nProvider>
    </RunProvider>
  )
  return { clock, chime, onExit, user, view }
}

/** The browser's screen lock, as a fake the test can watch. */
const fakeWakeLock = () => {
  const target = new EventTarget()
  const release = vi.fn(() => Promise.resolve())
  const sentinel = Object.assign(target, { released: false, release })
  const request = vi.fn(() => Promise.resolve(sentinel))
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true })
  return { request, release, sentinel }
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "wakeLock")
})

const show = () => {
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

describe("Guided Cooking Mode", () => {
  it("steps through the method and finishes", async () => {
    const { user, onExit } = cook()
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Previous step" }).disabled).toBe(true)
    await user.click(screen.getByRole("button", { name: "Next step" }))
    expect(screen.getByText("Step 2 of 3")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Next step" }))
    await user.click(screen.getByRole("button", { name: "Done cooking" }))
    expect(onExit).toHaveBeenCalled()
  })

  it("keeps the screen on, asks again when shown, and releases on the way out", async () => {
    const lock = fakeWakeLock()
    cook()
    expect(await screen.findByText("Screen stays on")).toBeDefined()
    lock.sentinel.released = true
    show()
    await waitFor(() => {
      expect(lock.request).toHaveBeenCalledTimes(2)
    })
    cleanup()
    expect(lock.release).toHaveBeenCalled()
  })

  it("says so where the screen cannot be kept on", async () => {
    cook()
    expect(await screen.findByText(/can't keep the screen on/)).toBeDefined()
  })

  it("starts a timer from the text and rings it after the page was hidden, on another step", async () => {
    const { user, clock, chime } = cook()
    await user.click(await screen.findByRole("button", { name: "Next step" }))
    await user.click(screen.getByRole("button", { name: "Start a timer for 5 min" }))
    expect(chime.prime).toHaveBeenCalled()
    clock.now = start + 60_000
    show()
    expect(screen.getByRole("timer").textContent).toBe("4:00")
    await user.click(screen.getByRole("button", { name: "Next step" }))
    expect(await screen.findByRole("button", { name: /^Step 2: change the timer, 4:00, Ready at/u })).toBeDefined()
    clock.now = start + 600_000
    show()
    expect(chime.ring).toHaveBeenCalledTimes(1)
    expect(screen.getAllByText(/Step 2 timer finished at/).length).toBeGreaterThan(0)
    show()
    expect(chime.ring).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: /^Step 2: change the timer, 0:00, Time is up/u }))
    await user.click(screen.getByRole("button", { name: "Done, clear it" }))
    expect(screen.queryByRole("button", { name: /^Step 2: change the timer/u })).toBeNull()
  })

  it("takes the session up again after a reload, without ringing for a timer that ended meanwhile", async () => {
    const before = cook()
    await before.user.click(await screen.findByRole("button", { name: "Next step" }))
    await before.user.click(screen.getByRole("button", { name: "Start a timer for 5 min" }))
    await before.user.click(screen.getByRole("button", { name: "Next step" }))
    await before.user.click(screen.getByRole("button", { name: "Start timer: 2 min" }))
    cleanup()

    // Three minutes on, the 2 minute timer of step 3 has run out and the 5 minute one has not.
    const after = cook({ at: start + 180_000 })
    expect(await screen.findByText("Step 3 of 3")).toBeDefined()
    show()
    expect(screen.getByRole("button", { name: /^Step 2: change the timer, 2:00/u })).toBeDefined()
    expect(screen.getByRole("button", { name: /^Step 3: change the timer, 0:00, Time is up/u })).toBeDefined()
    expect(after.chime.ring).not.toHaveBeenCalled()
    await after.user.click(screen.getByRole("button", { name: "Previous step" }))
    expect(after.chime.prime).toHaveBeenCalled()
    after.clock.now = start + 600_000
    show()
    expect(after.chime.ring).toHaveBeenCalledTimes(1)
  })

  it("starts over after finishing", async () => {
    const { user } = cook()
    await screen.findByText("Step 1 of 3")
    for (const name of ["Next step", "Next step", "Done cooking"]) {
      await user.click(screen.getByRole("button", { name }))
    }
    cleanup()
    cook()
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
  })

  it("keeps its place when minimised or left by going back, and drops it only when ended", async () => {
    const first = cook()
    await first.user.click(await screen.findByRole("button", { name: "Next step" }))
    await first.user.click(screen.getByRole("button", { name: "Minimise" }))
    expect(first.onExit).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"))
    })
    cleanup()

    const again = cook()
    expect(await screen.findByText("Step 2 of 3")).toBeDefined()
    await again.user.click(screen.getByRole("button", { name: "End cooking" }))
    const asked = await screen.findByRole("dialog", { name: "End cooking?" })
    await again.user.click(within(asked).getByRole("button", { name: "End cooking" }))
    expect(again.onExit).toHaveBeenCalledTimes(1)
    cleanup()
    cook()
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
  })

  it("starts clean when what was kept is unreadable, and works with storage blocked", async () => {
    window.localStorage.setItem(`refood.cooking.${marta.id}`, "{not json")
    cook()
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
    cleanup()

    const refuse = () => {
      throw new DOMException("blocked", "SecurityError")
    }
    vi.spyOn(window, "localStorage", "get").mockImplementation(refuse)
    const blocked = cook()
    await blocked.user.click(await screen.findByRole("button", { name: "Next step" }))
    expect(screen.getByText("Step 2 of 3")).toBeDefined()
    vi.restoreAllMocks()
  })

  it("ticks off scaled ingredients and explains the timer limit", async () => {
    const { user } = cook()
    await user.click(await screen.findByRole("button", { name: "Ingredients" }))
    const sheet = await screen.findByRole("dialog", { name: "Ingredients" })
    await user.click(within(sheet).getByRole("button", { name: "More servings" }))
    const box = within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /curd cheese/ })
    expect(within(sheet).getByRole("button", { name: /^600 g curd cheese/ })).toBeDefined()
    expect(within(sheet).getByText(/Unverified: read from a video frame/)).toBeDefined()
    await user.click(box)
    expect(box.checked).toBe(true)
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await user.click(screen.getByRole("button", { name: "About timers" }))
    expect(await screen.findByText(/A locked phone doesn't run this page/)).toBeDefined()
  })

  it.each([
    ["unavailable", "The chef couldn't answer that. Send your question again."],
    ["modelSilent", "The chef's AI service isn't answering right now. Try again in a few minutes."],
    ["notFound", "This recipe has changed or is gone. Leave cooking and open it again."],
    ["lost", "The connection dropped. Send your question again."]
  ] as const)("says why the chef's answer is %s", async (reason, words) => {
    const ask = () => Effect.fail(new ChefUnavailable({ reason }))
    const { user } = cook({ kitchen: { chef: { ask } } })
    await user.click(await screen.findByRole("button", { name: "Ask Chef" }))
    const sheet = await screen.findByRole("dialog", { name: "Ask Chef" })
    await user.type(within(sheet).getByRole("textbox", { name: "Your question" }), "Butter?")
    await user.click(within(sheet).getByRole("button", { name: "Send" }))
    expect(await within(sheet).findByText(words)).toBeDefined()
  })

  it("asks the chef about the step on screen and streams the answer", async () => {
    const ask = vi.fn<ChefApiShape["ask"]>((_question, onText) =>
      Effect.sync(() => {
        onText("Yes, use **butter**:\n- *Low heat*\n- [Guide](https://example.org/butter)")
      })
    )
    const { user } = cook({ kitchen: { chef: { ask } } })
    await user.click(await screen.findByRole("button", { name: "Next step" }))
    await user.click(screen.getByRole("button", { name: "Ask Chef" }))
    const sheet = await screen.findByRole("dialog", { name: "Ask Chef" })
    await user.type(within(sheet).getByRole("textbox", { name: "Your question" }), "**Butter** instead?")
    await user.click(within(sheet).getByRole("button", { name: "Send" }))
    expect((await within(sheet).findByText("butter")).tagName).toBe("STRONG")
    expect(within(sheet).getByText("Low heat").tagName).toBe("EM")
    expect(within(sheet).getByRole("link", { name: "Guide" }).getAttribute("href")).toBe("https://example.org/butter")
    expect(within(sheet).getByText("**Butter** instead?").querySelector("strong")).toBeNull()
    expect(ask.mock.calls[0]?.[0]).toMatchObject({
      recipeId: recipeIds.syrnyky,
      revisionId: recipeIds.second,
      step: 1,
      servings: 2,
      locale: "en",
      question: "**Butter** instead?"
    })
  })

  it("asks the chef again by itself when the answer was cut, and starts the answer over", async () => {
    let asked = 0
    const ask = vi.fn<ChefApiShape["ask"]>((_question, onText) =>
      Effect.suspend(() => {
        asked += 1
        onText(asked === 1 ? "Yes, bu" : "Yes, butter works.")
        return asked === 1 ? Effect.fail(new ChefUnavailable({ reason: "lost" })) : Effect.void
      })
    )
    const { user } = cook({ kitchen: { chef: { ask } }, tryAgainAfter: [1] })
    await user.click(await screen.findByRole("button", { name: "Ask Chef" }))
    const sheet = await screen.findByRole("dialog", { name: "Ask Chef" })
    await user.type(within(sheet).getByRole("textbox", { name: "Your question" }), "Butter?")
    await user.click(within(sheet).getByRole("button", { name: "Send" }))
    expect(await within(sheet).findByText("Yes, butter works.")).toBeDefined()
    expect(within(sheet).queryByRole("alert")).toBeNull()
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it("clears the wake-on notice when the browser releases the lock", async () => {
    const lock = fakeWakeLock()
    cook()
    expect(await screen.findByText("Screen stays on")).toBeDefined()
    act(() => {
      lock.sentinel.released = true
      lock.sentinel.dispatchEvent(new Event("release"))
    })
    expect(screen.queryByText("Screen stays on")).toBeNull()
  })

  it("speaks Ukrainian", async () => {
    cook({ locale: "uk" })
    expect(await screen.findByText("Крок 1 з 3")).toBeDefined()
    expect(screen.getByRole("button", { name: "Наступний крок" })).toBeDefined()
  })
})
