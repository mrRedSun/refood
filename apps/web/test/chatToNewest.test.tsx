// @vitest-environment happy-dom
import { act, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChatHistoryMessage } from "@refood/domain"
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

const reply = Schema.decodeUnknownSync(ChatHistoryMessage)({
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

/** happy-dom measures nothing, so a test says what changed its size. */
class FakeResizeObserver {
  static live = new Map<FakeResizeObserver, Set<Element>>()
  private readonly report: ResizeObserverCallback
  constructor(report: ResizeObserverCallback) {
    this.report = report
  }
  observe = (target: Element) => {
    FakeResizeObserver.live.set(this, (FakeResizeObserver.live.get(this) ?? new Set()).add(target))
  }
  unobserve = (target: Element) => {
    FakeResizeObserver.live.get(this)?.delete(target)
  }
  disconnect = () => {
    FakeResizeObserver.live.delete(this)
  }
  static resized(target: Element) {
    act(() => {
      for (const [observer, targets] of FakeResizeObserver.live) {
        // The one field the app reads.
        if (targets.has(target)) Reflect.apply(observer.report, undefined, [[{ target }], observer])
      }
    })
  }
}

describe("a growing composer", () => {
  let height = 5000

  beforeEach(() => {
    height = 5000
    FakeIntersectionObserver.live.clear()
    FakeResizeObserver.live.clear()
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    vi.spyOn(page(), "scrollHeight", "get").mockImplementation(() => height)
  })

  const opened = async () => {
    await open()
    await waitFor(() => {
      expect(page().scrollTop).toBe(5000)
    })
  }

  /** The field takes another line, which makes the page and the composer's holder that much taller. */
  const grow = (by: number) => {
    const dock = document.querySelector("[data-dock]")
    if (!(dock instanceof HTMLElement)) throw new Error("No composer")
    vi.spyOn(dock, "offsetHeight", "get").mockReturnValue(dock.offsetHeight + by)
    height += by
    FakeResizeObserver.resized(dock)
  }

  // Scrolled with no wheel, finger or key: a status bar tap, a screen reader, the browser's find.
  it("leaves a reader who is higher up where they are", async () => {
    await opened()
    page().scrollTop = 4400
    grow(26)
    expect(page().scrollTop).toBe(4400)
  })

  it("keeps a reader at the end there", async () => {
    await opened()
    grow(26)
    expect(page().scrollTop).toBe(5026)
  })

  it("does not stop the view keeping up with the conversation", async () => {
    await opened()
    grow(26)
    height += 300
    const conversation = screen.getByRole("log")
    FakeResizeObserver.resized(conversation)
    expect(page().scrollTop).toBe(5326)
  })
})
