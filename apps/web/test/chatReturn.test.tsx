// @vitest-environment happy-dom
// Leaving the app, or losing the connection, while the chef answers: the chat comes back by itself.
import { act, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import {
  AgentEvent,
  ChatCardId,
  ChatHistoryMessage,
  ChatMessageId,
  ChatPhotoId,
  ChatThreadId,
  FollowEvent
} from "@refood/domain"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeBrowserImaging } from "./imaging.ts"
import { planIds, planKitchen, thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()
afterEach(() => {
  vi.unstubAllGlobals()
})

const event = Schema.decodeUnknownSync(AgentEvent)
const text = (words: string) => event({ _tag: "TextDelta", text: words })
const done = event({ _tag: "Done" })
const repeated = event({ _tag: "Failed", reason: "messageRepeated" })
const cut = Stream.fail(new ApiUnavailable({ cause: "stream" }))
const idle = FollowEvent.cases.Idle.make({})
const said = (of: AgentEvent) => FollowEvent.cases.Said.make({ event: of })
const messageId = ChatMessageId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5d01")
const running = FollowEvent.cases.Running.make({ messageId, message: "Plan dinner", photos: [] })
const cardId = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70")
const other = {
  ...thread,
  id: ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5e02"),
  title: Option.some("Lunches")
}

const stored = (author: "member" | "agent", words: string, more: object = {}) =>
  Schema.decodeUnknownSync(ChatHistoryMessage)({
    author,
    text: words,
    at: "2027-01-04T09:01:00.000Z",
    holdsImported: false,
    photos: [],
    cards: [],
    ...more
  })

/** Answers the calls in turn, the last one for good. */
const inTurn = <Answers extends readonly [unknown, ...unknown[]]>(...answers: Answers) => {
  let call = 0
  return (): Answers[number] => {
    const answer = answers[Math.min(call, answers.length - 1)] ?? answers[0]
    call += 1
    return answer
  }
}

/** Waits short enough for a test. */
const soon = [1, 1, 1]

const open = (api: Partial<WebApiShape>, tryAgainAfter: readonly number[] = soon) =>
  renderApp(`/chat?thread=${thread.id}`, {
    api: fakeApi({ threads: Effect.succeed([thread, other]), ...api }),
    kitchen: planKitchen(),
    tryAgainAfter
  })

const send = async (words = "Plan dinner") => {
  const user = userEvent.setup()
  await user.type(await screen.findByRole("textbox", { name: "Message to the chef" }), words)
  await user.click(screen.getByRole("button", { name: "Send" }))
  return user
}

const noAlert = () => {
  expect(screen.queryByRole("alert")).toBeNull()
}

const backOnline = () => {
  act(() => {
    window.dispatchEvent(new Event("online"))
  })
}

describe("an answer whose connection is cut", () => {
  it("goes on where it was, with nothing twice and no error", async () => {
    const turn = vi.fn<WebApiShape["turn"]>(
      inTurn(
        Stream.concat(Stream.make(text("Borshch ")), cut),
        cut,
        Stream.make(text("Borshch "), text("on Monday."), done)
      )
    )
    open({ turn })
    await send()
    expect(await screen.findByText("Borshch on Monday.")).toBeDefined()
    noAlert()
    expect(new Set(turn.mock.calls.map((call) => call[4])).size).toBe(1)
    expect(within(screen.getByRole("log")).getAllByText("Plan dinner")).toHaveLength(1)
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull()
    })
  })

  it("is read from the chat when it ended out of sight", async () => {
    const messages = vi.fn<WebApiShape["messages"]>(
      inTurn(
        Effect.succeed([]),
        Effect.succeed([stored("member", "Plan dinner", { id: messageId }), stored("agent", "Borshch on Monday.")])
      )
    )
    open({ messages, turn: inTurn(Stream.concat(Stream.make(text("Borshch ")), cut), Stream.make(repeated)) })
    await send()
    expect(await screen.findByText("Borshch on Monday.")).toBeDefined()
    noAlert()
    expect(screen.getAllByText("Plan dinner")).toHaveLength(1)
  })

  it("says so once the server stayed out of reach, and still comes back by itself", async () => {
    const messages = vi.fn<WebApiShape["messages"]>(
      inTurn(Effect.succeed([]), Effect.succeed([stored("member", "Plan dinner", { id: messageId })]))
    )
    const follow = inTurn(
      Stream.make(idle),
      Stream.make(running, said(text("Borshch ")), said(text("it is.")), said(done))
    )
    open({ messages, follow, turn: inTurn(Stream.concat(Stream.make(text("Borshch ")), cut), cut) })
    await send()
    expect(await screen.findByText("The connection dropped before the reply finished.")).toBeDefined()
    backOnline()
    expect(await screen.findByText("Borshch it is.")).toBeDefined()
    noAlert()
    expect(screen.getAllByText("Plan dinner")).toHaveLength(1)
  })

  it("is asked for at once when the app was out of sight for a while", async () => {
    const sight = vi.spyOn(document, "visibilityState", "get")
    const now = vi.spyOn(Date, "now")
    const turn = vi.fn<WebApiShape["turn"]>(
      // The first connection is dead, and the browser does not say so.
      inTurn(
        Stream.concat(Stream.make(text("Borshch ")), Stream.never),
        Stream.make(text("Borshch "), text("it is."), done)
      )
    )
    open({ turn })
    await send()
    await screen.findByText("Borshch")
    const left = Date.now()
    const see = (state: DocumentVisibilityState, at: number) => {
      act(() => {
        sight.mockReturnValue(state)
        now.mockReturnValue(at)
        document.dispatchEvent(new Event("visibilitychange"))
      })
    }
    see("hidden", left)
    see("visible", left + 60_000)
    expect(await screen.findByText("Borshch it is.")).toBeDefined()
    expect(turn).toHaveBeenCalledTimes(2)
    sight.mockRestore()
    now.mockRestore()
  })
})

describe("a message that may not have arrived", () => {
  it("keeps its name when the Member sends it again", async () => {
    const turn = vi.fn<WebApiShape["turn"]>(inTurn(cut, Stream.make(text("Borshch."), done)))
    open({ turn }, [])
    const user = await send()
    await user.click(await screen.findByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Borshch.")).toBeDefined()
    expect(turn.mock.calls[1]?.[4]).toBe(turn.mock.calls[0]?.[4])
  })

  it("leaves the draft when the chat turns out to have it", async () => {
    let name: ChatMessageId | undefined
    const turn: WebApiShape["turn"] = (_id, _message, _photos, _locale, id) => {
      name = id
      return cut
    }
    const messages: WebApiShape["messages"] = (id) =>
      Effect.sync(() =>
        name === undefined || id !== thread.id
          ? []
          : [stored("member", "Plan dinner", { id: name }), stored("agent", "Borshch.")]
      )
    const { router } = open({ turn, messages }, [])
    await send()
    await screen.findByText("Couldn't send the message.")
    const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })
    expect(box().value).toBe("Plan dinner")
    await act(() => router.navigate({ to: "/chat", search: { thread: other.id } }))
    await act(() => router.navigate({ to: "/chat", search: { thread: thread.id } }))
    expect(await screen.findByText("Borshch.")).toBeDefined()
    expect(box().value).toBe("")
  })

  it("sends its photos again when their upload was cut", async () => {
    fakeBrowserImaging()
    const photo = ChatPhotoId.make("00000000-0000-4000-8000-000000000001")
    const uploadPhoto = vi.fn<WebApiShape["uploadPhoto"]>(
      inTurn(Effect.fail(new ApiUnavailable({ cause: "left" })), Effect.succeed(photo))
    )
    const turn = vi.fn<WebApiShape["turn"]>(() => Stream.make(text("A beet."), done))
    open({ uploadPhoto, turn })
    const user = userEvent.setup()
    await screen.findByRole("textbox", { name: "Message to the chef" })
    const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]')
    if (input === null) throw new Error("No photo field")
    await user.upload(input, [new File(["x"], "beet.jpg", { type: "image/jpeg" })])
    await screen.findByRole("img", { name: "Photo 1 of 1" })
    await user.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("A beet.")).toBeDefined()
    expect(uploadPhoto).toHaveBeenCalledTimes(2)
    expect(turn).toHaveBeenCalledOnce()
  })

  it("waits for the other answer in the chat, and goes back to the field", async () => {
    open({ turn: () => Stream.make(event({ _tag: "Failed", reason: "threadBusy" })) })
    await send()
    expect(await screen.findByText(/still answering another message/u)).toBeDefined()
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" }).value).toBe("Plan dinner")
  })

  it("still arrives when another chat is opened, and is shown on return", async () => {
    const queue = Effect.runSync(Queue.unbounded<AgentEvent>())
    const turn = vi.fn<WebApiShape["turn"]>(() => Stream.fromQueue(queue))
    const { router } = open({ turn })
    await send()
    await act(() => router.navigate({ to: "/chat", search: { thread: other.id } }))
    await waitFor(() => {
      expect(screen.queryByText("Plan dinner")).toBeNull()
    })
    await act(() => router.navigate({ to: "/chat", search: { thread: thread.id } }))
    expect(await screen.findByText("Plan dinner")).toBeDefined()
    Effect.runSync(Queue.offerAll(queue, [text("Borshch."), done]))
    expect(await screen.findByText("Borshch.")).toBeDefined()
    expect(turn).toHaveBeenCalledOnce()
  })
})

describe("a chat opened while the chef answers in it", () => {
  it("shows the answer running, then whole", async () => {
    const queue = Effect.runSync(Queue.unbounded<FollowEvent>())
    Effect.runSync(Queue.offerAll(queue, [running, said(text("Borshch "))]))
    open({
      messages: () => Effect.succeed([stored("member", "Plan dinner", { id: messageId })]),
      follow: () => Stream.fromQueue(queue)
    })
    expect(await screen.findByText("Borshch")).toBeDefined()
    expect(screen.getByRole("button", { name: "Stop" })).toBeDefined()
    Effect.runSync(Queue.offerAll(queue, [said(text("it is.")), said(done)]))
    expect(await screen.findByText("Borshch it is.")).toBeDefined()
    expect(screen.getAllByText("Plan dinner")).toHaveLength(1)
  })

  it("reads once more when the answer ended in between", async () => {
    const question = stored("member", "Plan dinner", { id: messageId })
    open({
      messages: inTurn(Effect.succeed([question]), Effect.succeed([question, stored("agent", "Borshch it is.")]))
    })
    expect(await screen.findByText("Borshch it is.")).toBeDefined()
  })
})

describe("Stop", () => {
  it("is told to the server, and shows at once", async () => {
    const stopTurn = vi.fn<WebApiShape["stopTurn"]>(
      inTurn(Effect.fail(new ApiUnavailable({ cause: "off" })), Effect.void)
    )
    const turn = vi.fn<WebApiShape["turn"]>(() => Stream.concat(Stream.make(text("Borshch ")), Stream.never))
    open({ stopTurn, turn })
    const user = await send()
    await screen.findByText("Borshch")
    await user.click(screen.getByRole("button", { name: "Stop" }))
    expect(screen.getByText("Stopped. Anything already changed stays changed.")).toBeDefined()
    await waitFor(() => {
      expect(stopTurn).toHaveBeenCalledTimes(2)
    })
    expect(stopTurn).toHaveBeenLastCalledWith(thread.id, turn.mock.calls[0]?.[4])
  })

  it("reaches an answer that began only after it", async () => {
    const queue = Effect.runSync(Queue.unbounded<AgentEvent>())
    const stopTurn = vi.fn<WebApiShape["stopTurn"]>(() => Effect.void)
    open({ stopTurn, turn: () => Stream.fromQueue(queue) })
    const user = await send()
    await user.click(await screen.findByRole("button", { name: "Stop" }))
    await waitFor(() => {
      expect(stopTurn).toHaveBeenCalledTimes(1)
    })
    Effect.runSync(Queue.offer(queue, text("Borshch ")))
    await waitFor(() => {
      expect(stopTurn).toHaveBeenCalledTimes(2)
    })
  })
})

describe("a tapped change whose connection is cut", () => {
  const proposal = { tool: "delete_recipe", input: { id: planIds.recipe, version: 1 } }
  const change = (state: "waiting" | "applied", more: object = {}) => [
    stored("member", "Delete it"),
    stored("agent", "Tap to delete it.", {
      cards: [{ id: cardId, card: { _tag: "Proposal", action: proposal, state } }],
      ...more
    })
  ]
  const applied = change("applied", {
    changes: [{ checkpointId: planIds.checkpoint, of: { _tag: "Applied", cardId }, standing: "ready" }]
  })

  it("is asked about, not tapped twice, and shows its Undo", async () => {
    const apply = vi.fn<WebApiShape["apply"]>(() => cut)
    open({
      apply,
      messages: inTurn(Effect.succeed(change("waiting")), Effect.succeed(applied))
    })
    await userEvent.click(await screen.findByRole("button", { name: /Delete/u }))
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
    expect(apply).toHaveBeenCalledOnce()
  })

  it("can be tapped again when it never arrived", async () => {
    open({ apply: () => cut, messages: () => Effect.succeed(change("waiting")) })
    await userEvent.click(await screen.findByRole("button", { name: /Delete/u }))
    expect(await screen.findByRole("alert")).toBeDefined()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Delete/u }).disabled).toBe(false)
  })

  it("shows as being applied in a chat opened meanwhile, until it is through", async () => {
    open({
      messages: inTurn(Effect.succeed(change("applied", { applying: [cardId] })), Effect.succeed(applied))
    })
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
  })
})
