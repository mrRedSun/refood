// @vitest-environment happy-dom
import { screen } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { ChatHistoryMessage } from "@refood/domain"
import { Effect, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { fakeApi, renderApp } from "./harness.tsx"
import { thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const renders = vi.hoisted(() => ({ turns: 0 }))

vi.mock("../src/features/chat/TurnView.tsx", () => ({
  TurnView: () => {
    renders.turns += 1
    return <p>A reply</p>
  }
}))

describe("typing in a conversation", () => {
  it("does not draw the conversation again", async () => {
    const reply = Schema.decodeUnknownSync(ChatHistoryMessage)({
      author: "agent",
      text: "Cook beets.",
      at: "2027-01-04T09:02:00.000Z",
      holdsImported: false,
      photos: [],
      cards: []
    })
    renderApp(`/chat?thread=${thread.id}`, {
      api: fakeApi({ threads: Effect.succeed([thread]), messages: () => Effect.succeed([reply]) })
    })
    await screen.findByText("A reply")
    const before = renders.turns
    await userEvent.type(screen.getByRole("textbox", { name: "Message to the chef" }), "many letters")
    expect(renders.turns).toBe(before)
  })
})
