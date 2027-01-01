// @vitest-environment happy-dom
import { act, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChatMessage } from "@refood/domain"
import { Effect, Schema, Stream } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeApi, renderApp } from "./harness.tsx"
import { thread } from "./planFixtures.ts"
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

/** The Member scrolls, which is listened for from the second frame after the chat opened. */
const scroll = async () => {
  await act(
    () =>
      new Promise<boolean>((done) => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            done(true)
          })
        })
      })
  )
  act(() => {
    window.dispatchEvent(new Event("scroll"))
  })
}

const button = () => screen.queryByRole("button", { name: "Scroll to the newest message" })

describe("the button to the newest message", () => {
  beforeEach(() => {
    FakeIntersectionObserver.live.clear()
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  })

  it("is not there right after opening a chat, and comes with the first scroll away from the end", async () => {
    await open()
    end("far")
    expect(button()).toBeNull()
    await scroll()
    expect(button()).not.toBeNull()
  })

  it("goes when the end is near, and hands its focus to the conversation", async () => {
    await open()
    end("far")
    await scroll()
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
    await scroll()
    end("far")
    expect(button()).toBeNull()
  })

  it("comes with a reply written out of sight, though nothing was scrolled", async () => {
    await open()
    await userEvent.type(screen.getByRole("textbox", { name: "Message to the chef" }), "More")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    end("far")
    expect(screen.queryByRole("button", { name: "Scroll to the reply being written" })).not.toBeNull()
  })
})
