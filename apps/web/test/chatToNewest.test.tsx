// @vitest-environment happy-dom
import { act, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChatMessage } from "@refood/domain"
import { Effect, Schema, Stream } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds, thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

/** happy-dom lays nothing out, so a test says where the end of the conversation is. */
class FakeIntersectionObserver {
  static live = new Set<FakeIntersectionObserver>()
  private readonly report: IntersectionObserverCallback
  constructor(report: IntersectionObserverCallback) {
    this.report = report
  }
  observe = () => {
    FakeIntersectionObserver.live.add(this)
  }
  disconnect = () => {
    FakeIntersectionObserver.live.delete(this)
  }
  tell(isIntersecting: boolean) {
    // The one field the app reads.
    Reflect.apply(this.report, undefined, [[{ isIntersecting }], this])
  }
}

/** The end is far below, or in view: the wider margin decides showing, the narrower one hiding. */
const end = (where: "far" | "near") => {
  act(() => {
    for (const observer of FakeIntersectionObserver.live) observer.tell(where === "near")
  })
}

const reply = Schema.decodeUnknownSync(ChatMessage)({
  author: "agent",
  text: "Cook beets.",
  at: "2027-01-04T09:02:00.000Z",
  holdsImported: false,
  photos: [],
  cards: []
})

const open = async () => {
  const view = renderApp(`/chat?thread=${thread.id}`, {
    api: fakeApi({
      threads: Effect.succeed([thread]),
      messages: () => Effect.succeed([reply]),
      turn: () => Stream.never
    })
  })
  await screen.findByText("Cook beets.")
  await waitFor(() => {
    expect(FakeIntersectionObserver.live.size).toBe(2)
  })
  return view
}

const page = () => document.scrollingElement ?? document.documentElement

const go = async (router: Awaited<ReturnType<typeof open>>["router"], href: string) => {
  await act(() => router.navigate({ href }))
}

const button = () => screen.queryByRole("button", { name: "Scroll to the newest message" })

describe("the button to the newest message", () => {
  beforeEach(() => {
    FakeIntersectionObserver.live.clear()
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  })

  it("shows whenever the end is far, with no scroll first", async () => {
    await open()
    end("far")
    expect(button()).not.toBeNull()
  })

  it("goes when the end is near, and hands its focus to the conversation", async () => {
    await open()
    end("far")
    button()?.focus()
    end("near")
    await waitFor(() => {
      expect(button()).toBeNull()
    })
    expect(document.activeElement).toBe(screen.getByRole("log"))
  })

  it("is not there in a chat that is still loading", async () => {
    renderApp(`/chat?thread=${thread.id}`, {
      api: fakeApi({ threads: Effect.succeed([thread]), messages: () => Effect.never })
    })
    await screen.findByRole("log")
    end("far")
    expect(button()).toBeNull()
  })

  it("says so when a reply is written out of sight", async () => {
    await open()
    await userEvent.type(screen.getByRole("textbox", { name: "Message to the chef" }), "More")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    end("far")
    expect(screen.queryByRole("button", { name: "Scroll to the reply being written" })).not.toBeNull()
  })
})

describe("where a chat opens", () => {
  beforeEach(() => {
    FakeIntersectionObserver.live.clear()
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
    vi.spyOn(page(), "scrollHeight", "get").mockReturnValue(5000)
  })

  const atEnd = async () => {
    await waitFor(() => {
      expect(page().scrollTop).toBe(5000)
    })
  }

  it("is its newest message, also after another tab", async () => {
    const { router } = await open()
    await atEnd()
    page().scrollTop = 1200
    await go(router, "/profile")
    await go(router, "/chat")
    await screen.findByText("Cook beets.")
    await atEnd()
  })

  it("is the place it was left for a Recipe, on the way back", async () => {
    const { router } = await open()
    await atEnd()
    page().scrollTop = 1200
    await go(router, `/recipes/${planIds.recipe}`)
    await go(router, `/chat?thread=${thread.id}`)
    await screen.findByText("Cook beets.")
    await waitFor(() => {
      expect(page().scrollTop).toBe(1200)
    })
  })
})
