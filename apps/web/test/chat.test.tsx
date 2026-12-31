// @vitest-environment happy-dom
import { screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { UndoConflict } from "@refood/domain"
import { Deferred, Effect, Queue, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { AgentEvent } from "../src/api/agentContract.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const event = Schema.decodeUnknownSync(AgentEvent)

const send = async (text: string) => {
  const user = userEvent.setup()
  await user.type(await screen.findByRole("textbox", { name: "Message to the chef" }), text)
  await user.click(screen.getByRole("button", { name: "Send" }))
  return user
}

describe("a thread's history", () => {
  it("asks once, and again only when the Member retries", async () => {
    const messages = vi.fn(() => Effect.fail(new ApiUnavailable({ cause: "offline" })))
    renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages }) })
    expect(await screen.findByText("Couldn't load this chat.")).toBeDefined()
    expect(messages).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => {
      expect(messages).toHaveBeenCalledTimes(2)
    })
  })
})

describe("a chat turn", () => {
  it("shows text as it streams without moving the reader, then offers Undo", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView")
    const queue = Effect.runSync(Queue.unbounded<AgentEvent>())
    const push = (value: unknown) => Effect.runSync(Queue.offer(queue, event(value)))
    renderApp("/chat", { api: fakeApi({ turn: () => Stream.fromQueue(queue) }) })
    await send("Plan dinner")

    push({ _tag: "TextDelta", text: "Borshch " })
    expect(await screen.findByText("Borshch")).toBeDefined()
    expect(screen.getByRole("button", { name: "Stop" })).toBeDefined()
    const scrolls = scroll.mock.calls.length
    push({ _tag: "ToolStarted", callId: "a", tool: "set_meal_slot" })
    push({ _tag: "TextDelta", text: "on Monday." })
    const reply = await screen.findByText("Borshch on Monday.")
    expect(reply.getAttribute("aria-live")).toBe("polite")
    expect(reply.getAttribute("aria-busy")).toBe("true")
    expect(scroll.mock.calls.length).toBe(scrolls)

    push({ _tag: "ToolFinished", callId: "a", tool: "set_meal_slot", outcome: "succeeded" })
    push({ _tag: "Checkpoint", checkpointId: planIds.checkpoint })
    push({ _tag: "Done" })
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
    expect(reply.getAttribute("aria-busy")).toBe("false")
  })

  it("applies a proposed change only when the Member taps it", async () => {
    const apply = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    const action = { tool: "delete_recipe", input: { id: planIds.recipe } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    renderApp("/chat", { api: fakeApi({ turn, apply }) })
    const user = await send("Delete borshch")
    const button = await screen.findByRole("button", { name: "Apply: Delete a recipe" })
    expect(apply).not.toHaveBeenCalled()
    await user.click(button)
    expect(apply).toHaveBeenCalledWith(action)
    expect(await screen.findByText("Applied")).toBeDefined()
  })

  it("holds Undo while it is on its way, and says why it could not undo", async () => {
    const gate = Effect.runSync(Deferred.make<null>())
    const undo = vi.fn(() =>
      Deferred.await(gate).pipe(Effect.andThen(Effect.fail(new UndoConflict({ changedSince: [] }))))
    )
    const turn = () =>
      Stream.fromIterable([event({ _tag: "Checkpoint", checkpointId: planIds.checkpoint }), event({ _tag: "Done" })])
    renderApp("/chat", { api: fakeApi({ turn, undo }) })
    const user = await send("Change it")
    const button = await screen.findByRole("button", { name: "Undo" })
    await user.click(button)
    await user.click(button)
    expect(button.getAttribute("aria-busy")).toBe("true")
    expect(undo).toHaveBeenCalledTimes(1)
    Effect.runSync(Deferred.succeed(gate, null))
    expect(await screen.findByText("Something changed since, so nothing was undone.")).toBeDefined()
    await waitFor(() => {
      expect(button.getAttribute("aria-busy")).toBe("false")
    })
  })

  it("speaks Ukrainian, starting from a suggested question", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk-UA"])
    const turn = vi.fn(() => Stream.fromIterable([event({ _tag: "Failed", reason: "quotaExhausted" })]))
    renderApp("/chat", {
      api: fakeApi({ turn, me: Effect.succeed({ ...marta, locale: "uk" }) })
    })
    await userEvent.click(await screen.findByRole("button", { name: "Що приготувати за 30 хвилин?" }))
    expect(await screen.findByText("Шеф вичерпав ліміт. Спробуйте пізніше.")).toBeDefined()
  })
})
