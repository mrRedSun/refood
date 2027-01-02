// @vitest-environment happy-dom
// Notifications in the browser: the switch in Profile, the one offer in the chat, and telling the
// server which answers were seen to their end.
import { act, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import {
  AgentEvent,
  ChatThreadId,
  PushSubscription,
  PushSubscriptionRefused,
  type PushSubscriptionRequest
} from "@refood/domain"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { SubscribeFailed, type PushDevice } from "../src/features/notifications/device.ts"
import type { Permission, Support } from "../src/features/notifications/model/notifications.ts"
import { notificationsKey } from "../src/features/notifications/remembered.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, memoryStore, renderApp } from "./harness.tsx"
import { planKitchen, thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const event = Schema.decodeUnknownSync(AgentEvent)
const publicKey = "server-key"
const subscription = PushSubscription.make({
  endpoint: "https://fcm.googleapis.com/fcm/send/invented",
  p256dh: `B${"a".repeat(86)}`,
  auth: "b".repeat(22)
})
const switchName = "Tell me when an answer is ready or a timer ends"

/** A browser whose answers a test decides, with what it was asked. */
const browser = (
  given: {
    readonly support?: Support
    readonly permission?: Permission
    readonly answer?: Permission
    readonly fails?: boolean
  } = {}
) => {
  const asked: string[] = []
  const state: { permission: Permission; open: (path: string) => void } = {
    permission: given.permission ?? "default",
    open: () => undefined
  }
  const device: PushDevice = {
    support: () => given.support ?? "supported",
    permission: () => state.permission,
    ask: () => {
      asked.push("ask")
      state.permission = given.answer ?? "granted"
      return Promise.resolve(state.permission)
    },
    subscribe: (key) =>
      Effect.suspend(() => {
        asked.push(`subscribe ${key}`)
        return given.fails === true
          ? Effect.fail(new SubscribeFailed({ cause: "no service" }))
          : Effect.succeed(subscription)
      }),
    unsubscribe: Effect.sync(() => {
      asked.push("unsubscribe")
    }),
    onOpen: (open) => {
      state.open = open
      return () => undefined
    }
  }
  return { device, asked, state }
}

/** A server with a key, and what it was told. */
const server = (over: Partial<WebApiShape> = {}) => {
  const puts: PushSubscriptionRequest[] = []
  const seen: ChatThreadId[] = []
  const removed: string[] = []
  const api = fakeApi({
    pushAvailability: Effect.succeed({ _tag: "On", publicKey }),
    subscribePush: (request) =>
      Effect.sync(() => {
        puts.push(request)
      }),
    unsubscribePush: Effect.sync(() => {
      removed.push("removed")
    }),
    answerSeen: (threadId) =>
      Effect.sync(() => {
        seen.push(threadId)
      }),
    threads: Effect.succeed([thread]),
    ...over
  })
  return { api, puts, seen, removed }
}

const rememberOn = (onFor: string = marta.id, offered = true) => {
  window.localStorage.setItem(notificationsKey, JSON.stringify({ onFor, offered }))
}
const remembered = (): unknown => JSON.parse(window.localStorage.getItem(notificationsKey) ?? "null")

const show = (visibility: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility)
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

describe("the switch in Profile", () => {
  it("asks the browser only after the tap, then gives the server its subscription", async () => {
    const { device, asked } = browser()
    const { api, puts } = server()
    renderApp("/profile", { api, push: device })
    const toggle = await screen.findByRole("switch", { name: switchName })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    expect(asked).toEqual([])
    await userEvent.click(toggle)
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: switchName }).getAttribute("aria-checked")).toBe("true")
    })
    expect(asked.slice(0, 2)).toEqual(["ask", `subscribe ${publicKey}`])
    expect(puts[0]).toEqual({ ...subscription, locale: "en" })
    expect(remembered()).toEqual({ onFor: marta.id, offered: true })
  })

  it("turns off in the browser and on the server", async () => {
    rememberOn()
    const { device, asked } = browser({ permission: "granted" })
    const { api, removed } = server()
    renderApp("/profile", { api, push: device })
    await userEvent.click(await screen.findByRole("switch", { name: switchName, checked: true }))
    await screen.findByRole("switch", { name: switchName, checked: false })
    expect(asked.at(-1)).toBe("unsubscribe")
    expect(removed).toEqual(["removed"])
    expect(remembered()).toEqual({ onFor: null, offered: true })
  })

  it("is off in the browser even when the server cannot be told", async () => {
    rememberOn()
    const { device, asked } = browser({ permission: "granted" })
    const { api } = server({ unsubscribePush: Effect.fail(new ApiUnavailable({ cause: "offline" })) })
    renderApp("/profile", { api, push: device })
    await userEvent.click(await screen.findByRole("switch", { name: switchName, checked: true }))
    await screen.findByRole("switch", { name: switchName, checked: false })
    expect(asked.at(-1)).toBe("unsubscribe")
  })

  it("stays off and says so when the browser's push service gives nothing", async () => {
    const { device } = browser({ fails: true })
    const { api, puts } = server()
    renderApp("/profile", { api, push: device })
    await userEvent.click(await screen.findByRole("switch", { name: switchName }))
    expect(await screen.findByText("Notifications could not be turned on. Try again.")).toBeTruthy()
    expect(screen.getByRole("switch", { name: switchName }).getAttribute("aria-checked")).toBe("false")
    expect(puts).toEqual([])
  })

  it("says that the browser blocks them, after a no and from the start", async () => {
    const { device } = browser({ answer: "denied" })
    renderApp("/profile", { api: server().api, push: device })
    await userEvent.click(await screen.findByRole("switch", { name: switchName }))
    expect(await screen.findByText(/Your browser blocks notifications/u)).toBeTruthy()
    expect(screen.queryByRole("switch", { name: switchName })).toBeNull()
  })

  it("notices a permission given in the browser's settings when the Member comes back", async () => {
    const { device, state } = browser({ permission: "denied" })
    renderApp("/profile", { api: server().api, push: device })
    await screen.findByText(/Your browser blocks notifications/u)
    state.permission = "default"
    show("visible")
    expect(await screen.findByRole("switch", { name: switchName })).toBeTruthy()
  })

  it("says what an iPhone needs first", async () => {
    const { device } = browser({ support: "needsHomeScreen" })
    renderApp("/profile", { api: server().api, push: device })
    expect(await screen.findByText(/add refood to the home screen/u)).toBeTruthy()
  })

  it("is not there when the server has no key", async () => {
    const { device } = browser()
    renderApp("/profile", { push: device })
    await screen.findByRole("button", { name: "Sign out" })
    expect(screen.queryByText(switchName)).toBeNull()
  })
})

describe("a browser that had them on", () => {
  it("tells the server again on each visit, in the language it has now", async () => {
    rememberOn()
    const { device, asked } = browser({ permission: "granted" })
    const { api, puts } = server()
    renderApp("/plan", {
      api,
      push: device,
      store: memoryStore(JSON.stringify({ locale: "uk" })).store
    })
    await waitFor(() => {
      expect(puts.length).toBeGreaterThan(0)
    })
    expect(puts.at(-1)?.locale).toBe("uk")
    expect(asked).not.toContain("ask")
  })

  it("switches itself off when the server refuses its push service", async () => {
    rememberOn()
    const { device } = browser({ permission: "granted" })
    const { api } = server({
      subscribePush: () => Effect.fail(new PushSubscriptionRefused({ reason: "unknownService" }))
    })
    renderApp("/profile", { api, push: device })
    expect(await screen.findByRole("switch", { name: switchName, checked: false })).toBeTruthy()
  })

  it("ends the subscription of a Member who is no longer the one signed in", async () => {
    rememberOn("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5fff")
    const { device, asked } = browser({ permission: "granted" })
    const { api, puts } = server()
    renderApp("/profile", { api, push: device })
    await waitFor(() => {
      expect(asked).toContain("unsubscribe")
    })
    expect(puts).toEqual([])
    await waitFor(() => {
      expect(remembered()).toEqual({ onFor: null, offered: true })
    })
  })

  it("ends its subscription on signing out", async () => {
    rememberOn()
    const { device, asked } = browser({ permission: "granted" })
    renderApp("/profile", { api: server().api, push: device })
    await screen.findByRole("switch", { name: switchName, checked: true })
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }))
    await waitFor(() => {
      expect(asked.at(-1)).toBe("unsubscribe")
    })
    expect(remembered()).toEqual({ onFor: null, offered: true })
  })
})

describe("an answer in the chat", () => {
  /** Sends a message, and answers with the way to end its reply. */
  const ask = async (push: PushDevice, over: Partial<WebApiShape> = {}) => {
    const reply = Effect.runSync(Queue.unbounded<AgentEvent>())
    const told = server({
      turn: () => Stream.fromQueue(reply).pipe(Stream.takeUntil((each) => each._tag === "Done")),
      ...over
    })
    const app = renderApp(`/chat?thread=${thread.id}`, { api: told.api, kitchen: planKitchen(), push })
    const user = userEvent.setup()
    await user.type(await screen.findByRole("textbox", { name: "Message to the chef" }), "Plan dinner")
    await user.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByText("Plan dinner")
    Effect.runSync(Queue.offer(reply, event({ _tag: "TextDelta", text: "Soup" })))
    await screen.findByText("Soup")
    const end = () =>
      act(async () => {
        Effect.runSync(Queue.offer(reply, event({ _tag: "Done" })))
        await new Promise((resolve) => setTimeout(resolve, 30))
      })
    return { ...told, ...app, end }
  }
  const offer = () => screen.queryByRole("region", { name: switchName })

  it("is reported as seen when it ends on screen, and nothing is offered", async () => {
    const { seen, end } = await ask(browser().device)
    expect(seen).toEqual([])
    await end()
    expect(seen).toEqual([thread.id])
    expect(offer()).toBeNull()
  })

  it("is not reported while the page is hidden, though its stream is open", async () => {
    const { seen, end } = await ask(browser().device)
    show("hidden")
    await end()
    expect(seen).toEqual([])
    show("visible")
    await waitFor(() => {
      expect(seen).toEqual([thread.id])
    })
  })

  it("is not reported from another tab of refood", async () => {
    const { seen, end, router } = await ask(browser().device)
    await act(() => router.navigate({ to: "/pantry" }))
    await end()
    expect(seen).toEqual([])
  })

  it("is offered a notification once after it was left running", async () => {
    const { device, asked } = browser()
    const { end } = await ask(device)
    show("hidden")
    show("visible")
    expect(offer()).toBeNull()
    await end()
    const card = await screen.findByRole("region", { name: switchName })
    // Shown is offered: another visit does not ask again.
    expect(remembered()).toEqual({ onFor: null, offered: true })
    await userEvent.click(within(card).getByRole("button", { name: "Turn on" }))
    await waitFor(() => {
      expect(offer()).toBeNull()
    })
    expect(asked[0]).toBe("ask")
    expect(remembered()).toEqual({ onFor: marta.id, offered: true })
  })

  it("puts the offer away on Not now, without asking the browser", async () => {
    const { device, asked } = browser()
    const { end } = await ask(device)
    show("hidden")
    await end()
    show("visible")
    const card = await screen.findByRole("region", { name: switchName })
    await userEvent.click(within(card).getByRole("button", { name: "Not now" }))
    expect(offer()).toBeNull()
    expect(asked).toEqual([])
  })

  it("is offered nothing when it was offered before", async () => {
    window.localStorage.setItem(notificationsKey, JSON.stringify({ onFor: null, offered: true }))
    const { end } = await ask(browser().device)
    show("hidden")
    await end()
    show("visible")
    expect(offer()).toBeNull()
  })
})

it("opens the page of a tapped notification in this window", async () => {
  const { device, state } = browser()
  const { router } = renderApp("/plan", {
    api: server({ threads: Effect.succeed([{ ...thread, title: Option.some("Dinner") }]) }).api,
    kitchen: planKitchen(),
    push: device
  })
  await screen.findByRole("navigation")
  act(() => {
    state.open(`/chat?thread=${thread.id}`)
  })
  await waitFor(() => {
    expect(router.state.location.pathname).toBe("/chat")
  })
  expect(router.state.location.search).toEqual({ thread: thread.id })
})
