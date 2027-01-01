// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChatThread, SignedInMember } from "@refood/domain"
import { Deferred, Effect, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { ids, marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const other = Schema.decodeUnknownSync(ChatThread)({
  id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
  memberId: ids.marta,
  householdId: ids.household,
  title: "Soup week",
  sharedWithHousehold: false,
  createdAt: "2027-01-05T09:00:00.000Z"
})

const taras = Schema.decodeUnknownSync(SignedInMember)({
  id: ids.taras,
  displayName: "Taras Melnyk",
  locale: "en",
  householdId: ids.household
})

const threads = (overrides: Partial<WebApiShape> = {}) =>
  fakeApi({ threads: Effect.succeed([thread, other]), ...overrides })

const field = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })

const type = async (text: string) => {
  await userEvent.type(await field(), text)
}

const shows = async (text: string) => {
  await waitFor(async () => {
    expect((await field()).value).toBe(text)
  })
}

const go = async (router: ReturnType<typeof renderApp>["router"], to: string) => {
  await act(() => router.navigate({ href: to }))
}

/** Everything this browser has stored. */
const kept = (): readonly (string | null)[] =>
  Array.from({ length: window.localStorage.length }, (_, index) =>
    window.localStorage.getItem(window.localStorage.key(index) ?? "")
  )

const chat = (id: string) => `/chat?thread=${id}`

describe("the unsent message", () => {
  it("is still there after another tab, and after a reload", async () => {
    const { router } = renderApp(chat(thread.id), { api: threads() })
    await type("Something with beets")
    await go(router, "/profile")
    await go(router, "/chat")
    await shows("Something with beets")

    cleanup()
    renderApp(chat(thread.id), { api: threads() })
    await shows("Something with beets")
  })

  it("belongs to the chat it was typed in, a chat not started yet included", async () => {
    const { router } = renderApp("/chat", { api: threads() })
    await type("New chat words")
    await go(router, chat(thread.id))
    await shows("")
    await type("First")
    await go(router, chat(other.id))
    await shows("")
    await type("Second")
    await go(router, chat(thread.id))
    await shows("First")
    cleanup()
    renderApp("/chat", { api: threads() })
    await shows("New chat words")
  })

  it("is gone once sent, also after another tab", async () => {
    const turn = () => Stream.never
    const { router } = renderApp(chat(thread.id), { api: threads({ turn }) })
    await type("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await shows("")
    await go(router, "/profile")
    await go(router, "/chat")
    await shows("")
  })

  it("stays when something else is sent", async () => {
    const turn = vi.fn<WebApiShape["turn"]>(() => Stream.never)
    renderApp(chat(thread.id), { api: threads({ turn }) })
    await type("half a thought")
    await userEvent.click(screen.getByRole("button", { name: "What can I cook in 30 minutes?" }))
    await waitFor(() => {
      expect(turn).toHaveBeenCalledOnce()
    })
    await shows("half a thought")
  })

  it("comes back when it could not be sent, and leaves with Try again", async () => {
    let fail = true
    const turn: WebApiShape["turn"] = () =>
      fail ? Stream.fail(new ApiUnavailable({ cause: "offline" })) : Stream.never
    renderApp(chat(thread.id), { api: threads({ turn }) })
    await type("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByText("Couldn't send the message.")
    await shows("Plan my week")
    fail = false
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    await shows("")
  })

  it("is not doubled in the conversation when sent again from the field", async () => {
    const turn: WebApiShape["turn"] = () => Stream.fail(new ApiUnavailable({ cause: "offline" }))
    renderApp(chat(thread.id), { api: threads({ turn }) })
    await type("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await shows("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => {
      expect(screen.getAllByText("Couldn't send the message.")).toHaveLength(1)
    })
    await shows("Plan my week")
  })

  it("comes back to the new chat when no chat could be started", async () => {
    const createThread = Effect.fail(new ApiUnavailable({ cause: "offline" }))
    renderApp("/chat", { api: fakeApi({ createThread }) })
    await type("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await screen.findByText("Couldn't send the message.")
    await shows("Plan my week")
  })

  it("keeps what is typed while a new chat is being started", async () => {
    const started = Deferred.makeUnsafe<boolean>()
    const createThread = Deferred.await(started).pipe(Effect.as(thread))
    renderApp("/chat", { api: fakeApi({ createThread, turn: () => Stream.never }) })
    await type("Plan my week")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await type("and then")
    await act(() => Effect.runPromise(Deferred.succeed(started, true)))
    await shows("and then")
  })

  it("is not shown to another Member on the same browser", async () => {
    renderApp(chat(thread.id), { api: threads() })
    await type("Marta's words")
    cleanup()
    renderApp(chat(thread.id), { api: threads({ me: Effect.succeed(taras) }) })
    await shows("")
  })

  it("is removed by signing out", async () => {
    const { router } = renderApp(chat(thread.id), { api: threads() })
    await type("Marta's words")
    await go(router, "/profile")
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }))
    await screen.findByRole("button", { name: "Sign in" })
    expect(Object.keys(window.localStorage).filter((key) => key.includes(marta.id))).toEqual([])
  })

  it("is forgotten once its chat is gone", async () => {
    renderApp(chat(thread.id), { api: threads() })
    await type("kept")
    cleanup()
    renderApp(chat(other.id), { api: threads() })
    await type("dropped")
    cleanup()
    renderApp("/chat", { api: fakeApi({ threads: Effect.succeed([thread]) }) })
    await waitFor(() => {
      expect(kept()).not.toContain("dropped")
    })
    expect(kept()).toContain("kept")
  })

  it("can be typed when the browser refuses storage, and still survives another tab", async () => {
    const refuse = () => {
      throw new DOMException("refused", "SecurityError")
    }
    for (const method of ["getItem", "setItem", "removeItem", "key"] as const) {
      vi.spyOn(window.localStorage, method).mockImplementation(refuse)
    }
    const { router } = renderApp(chat(thread.id), { api: threads() })
    await type("still here")
    await go(router, "/profile")
    await go(router, "/chat")
    await shows("still here")
  })
})
