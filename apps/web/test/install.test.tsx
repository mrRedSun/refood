// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { createInstallStore, installKey, snoozeMs } from "../src/features/install/store.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { thread } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

const start = Date.parse("2027-01-04T09:00:00.000Z")

/** A browser that can install: its own store, as main.tsx makes one before the app renders. */
const browser = (options: { readonly now?: () => number; readonly standalone?: boolean } = {}) => {
  const target = new EventTarget()
  const store = createInstallStore(target, {
    now: options.now ?? (() => start),
    standalone: () => options.standalone ?? false
  })
  const offer = (outcome: "accepted" | "dismissed" = "accepted") => {
    const prompt = vi.fn(() => Promise.resolve())
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome })
    })
    act(() => {
      target.dispatchEvent(event)
    })
    return { event, prompt }
  }
  return { target, store, offer }
}

const card = () => screen.queryByRole("region", { name: "Install refood" })

const open = async (install: ReturnType<typeof browser>["store"], path = `/chat?thread=${thread.id}`) => {
  const view = renderApp(path, { install, api: fakeApi({ threads: Effect.succeed([thread]) }) })
  await screen.findByRole("navigation", { name: "Main sections" })
  return view
}

const press = async (name: string) => {
  await userEvent.click(screen.getByRole("button", { name }))
}

const gone = async () => {
  await waitFor(() => {
    expect(card()).toBeNull()
  })
}

describe("offering to install", () => {
  it("shows nothing in a browser that never offers", async () => {
    const { store } = browser()
    await open(store)
    expect(card()).toBeNull()
    await open(store, "/profile").catch(() => undefined)
    expect(screen.queryByRole("button", { name: "Install refood" })).toBeNull()
  })

  it("holds back the browser's bar, also for an offer made before the app renders", async () => {
    const { store, offer } = browser()
    const { event } = offer()
    expect(event.defaultPrevented).toBe(true)
    await open(store)
    expect(card()).not.toBeNull()
  })

  it("installs from the card and does not offer it again", async () => {
    const first = browser()
    await open(first.store)
    const { prompt } = first.offer("accepted")
    await press("Install")
    expect(prompt).toHaveBeenCalledOnce()
    await gone()
    cleanup()
    const later = browser({ now: () => start + snoozeMs * 10 })
    await open(later.store)
    later.offer()
    expect(card()).toBeNull()
  })

  it.each([
    ["refused in the browser's dialog", "Install"],
    ["answered Not now", "Not now"]
  ])("is not offered again for 30 days after it was %s", async (_, answer) => {
    const first = browser()
    await open(first.store)
    first.offer("dismissed")
    await press(answer)
    await gone()
    cleanup()
    const soon = browser({ now: () => start + snoozeMs - 1 })
    await open(soon.store)
    soon.offer()
    expect(card()).toBeNull()
    cleanup()
    const later = browser({ now: () => start + snoozeMs })
    await open(later.store)
    later.offer()
    expect(card()).not.toBeNull()
  })

  it("is gone once installed by the browser's own menu, and in an installed app", async () => {
    const { store, offer, target } = browser()
    await open(store)
    offer()
    act(() => {
      target.dispatchEvent(new Event("appinstalled"))
    })
    await gone()
    offer()
    expect(card()).toBeNull()
    cleanup()
    window.localStorage.clear()
    const installed = browser({ standalone: true })
    await open(installed.store)
    installed.offer()
    expect(card()).toBeNull()
  })

  it("keeps a Profile row, also after Not now", async () => {
    const { store, offer } = browser()
    const { router } = await open(store)
    const { prompt } = offer()
    await press("Not now")
    await act(() => router.navigate({ to: "/profile" }))
    await userEvent.click(await screen.findByRole("button", { name: /^Install refood/ }))
    expect(prompt).toHaveBeenCalledOnce()
  })

  it("is the row alone on Profile", async () => {
    const { store, offer } = browser()
    const { router } = await open(store)
    offer()
    await act(() => router.navigate({ to: "/profile" }))
    await screen.findByRole("button", { name: /^Install refood/ })
    await gone()
  })

  it("is only in Profile on a desktop", async () => {
    mediaQueries({ desktop: true })
    const { store, offer } = browser()
    const { router } = renderApp("/chat", { install: store })
    await screen.findByRole("navigation", { name: "Main sections" })
    offer()
    expect(card()).toBeNull()
    await act(() => router.navigate({ to: "/profile" }))
    expect(await screen.findByRole("button", { name: /^Install refood/ })).not.toBeNull()
  })

  it("waits while the chef is replying", async () => {
    const { store, offer } = browser()
    renderApp(`/chat?thread=${thread.id}`, {
      install: store,
      api: fakeApi({ threads: Effect.succeed([thread]), turn: () => Stream.never })
    })
    await userEvent.type(await screen.findByRole("textbox", { name: "Message to the chef" }), "Hello")
    await press("Send")
    offer()
    expect(card()).toBeNull()
  })

  it("reads what is stored as nothing when it is not what it wrote", async () => {
    window.localStorage.setItem(installKey, "{broken")
    const { store, offer } = browser()
    await open(store)
    offer()
    expect(card()).not.toBeNull()
  })

  // Last: happy-dom's storage keeps a spy after it is restored.
  it("works when the browser refuses storage, for as long as the page", async () => {
    for (const method of ["getItem", "setItem"] as const) {
      vi.spyOn(window.localStorage, method).mockImplementation(() => {
        throw new DOMException("refused", "SecurityError")
      })
    }
    const { store, offer } = browser()
    await open(store)
    offer()
    await press("Not now")
    await gone()
    offer()
    expect(card()).toBeNull()
  })
})
