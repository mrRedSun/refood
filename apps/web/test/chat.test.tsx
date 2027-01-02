// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import {
  AgentCheckpointId,
  AgentEvent,
  ChatCardId,
  ChatHistoryMessage,
  SavedSuggestion,
  UndoConflict
} from "@refood/domain"
import { Deferred, Effect, Option, Queue, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { planIds, planKitchen, recipes, thread } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const event = Schema.decodeUnknownSync(AgentEvent)
const chatMessage = Schema.decodeUnknownSync(ChatHistoryMessage)

const cardId = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70")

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

  it("renders loaded assistant history as Markdown while keeping member history plain text", async () => {
    const history = [
      chatMessage({
        author: "member",
        text: "**Member** - raw",
        at: "2027-01-04T09:01:00.000Z",
        holdsImported: false,
        photos: [],
        cards: []
      }),
      chatMessage({
        author: "agent",
        text: "### Plan\n\n1. Cook **Syrnyky**\n2. Keep `foo_bar_baz` intact",
        at: "2027-01-04T09:02:00.000Z",
        holdsImported: false,
        photos: [],
        cards: []
      })
    ]
    renderApp(`/chat?thread=${planIds.thread}`, {
      api: fakeApi({ messages: () => Effect.succeed(history) })
    })
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeDefined()
    expect(screen.getByText("Syrnyky").tagName).toBe("STRONG")
    expect(screen.getByText("foo_bar_baz").tagName).toBe("CODE")
    const memberLine = screen.getByText("**Member** - raw")
    expect(memberLine.tagName).toBe("P")
    expect(memberLine.querySelector("strong")).toBeNull()
  })
})

describe("importing from chat", () => {
  it("opens the progress of an import the chef started", async () => {
    const turn = () =>
      Stream.fromIterable([
        event({ _tag: "Card", id: cardId, card: { _tag: "ImportJob", jobId: recipeIds.job } }),
        event({ _tag: "Done" })
      ])
    const { router } = renderApp("/chat", {
      api: fakeApi({ turn }),
      kitchen: fakeKitchen({ recipes: { followImport: () => Effect.never } })
    })
    const user = await send("Import that")
    await user.click(await screen.findByRole("link", { name: "See import progress" }))
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ job: recipeIds.job })
    })
  })
})

describe("a replaced suggestion", () => {
  const recipe = (title: string) => ({
    _tag: "Suggestion",
    content: {
      title,
      locale: "en",
      servings: 2,
      ingredients: [
        { name: "Beetroot", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
      ],
      steps: [{ text: "Cook the beetroot until tender.", timerSeconds: 1200 }]
    },
    photo: null,
    savedAs: null
  })
  const soup = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f71")
  const salad = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f72")
  const stew = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f73")
  const history = (saladSaved: boolean) => () =>
    Effect.succeed(
      [
        {
          author: "agent",
          text: "Two ideas.",
          cards: [
            { id: soup, card: recipe("Beet soup") },
            { id: salad, card: { ...recipe("Beet salad"), savedAs: saladSaved ? recipeIds.syrnyky : null } }
          ]
        },
        { author: "member", text: "Swap both for something warmer", cards: [] },
        {
          author: "agent",
          text: "A stew instead.",
          cards: [{ id: stew, card: { ...recipe("Beet stew"), replaces: [soup, salad] } }]
        }
      ].map((message) =>
        Schema.decodeUnknownSync(Schema.toCodecJson(ChatHistoryMessage))({
          ...message,
          at: "2026-12-30T10:00:00.000Z",
          holdsImported: false,
          photos: []
        })
      )
    )

  it("steps back to one quiet line after a reload, which opens it again", async () => {
    renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages: history(false) }) })
    const user = userEvent.setup()

    expect(await screen.findByRole("heading", { name: "Beet stew" })).toBeDefined()
    expect(screen.queryByRole("heading", { name: "Beet soup" })).toBeNull()
    const line = screen.getByRole("button", { name: "Beet soup, replaced. Show it again" })
    expect(line.textContent).toContain("Replaced")
    expect(screen.getByRole("button", { name: "Beet salad, replaced. Show it again" })).toBeDefined()
    await user.click(line)
    expect(await screen.findByRole("heading", { name: "Beet soup" })).toBeDefined()
    expect(screen.getAllByText("The chef suggested a newer version of this dish further down.")).toHaveLength(1)
  })

  it("stays as it is when it was saved, and says that a newer version exists", async () => {
    renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages: history(true) }) })

    expect(await screen.findByRole("heading", { name: "Beet salad" })).toBeDefined()
    expect(screen.getByText("The chef suggested a newer version of this dish further down.")).toBeDefined()
    expect(screen.getByRole("button", { name: "Beet soup, replaced. Show it again" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Beet salad, replaced. Show it again" })).toBeNull()
  })
})

describe("a suggested recipe", () => {
  const card = {
    _tag: "Suggestion",
    content: {
      title: "Buttered beets",
      locale: "en",
      servings: 2,
      ingredients: [
        { name: "Beetroot", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
      ],
      steps: [{ text: "Cook the beetroot until tender.", timerSeconds: 1200 }]
    },
    photo: null,
    savedAs: null
  }

  it("is read from its card after a reload, saved once tapped, and can be undone", async () => {
    const messages = () =>
      Effect.succeed([
        Schema.decodeUnknownSync(Schema.toCodecJson(ChatHistoryMessage))({
          author: "agent",
          text: "A quick one.",
          at: "2026-12-30T10:00:00.000Z",
          holdsImported: false,
          photos: [],
          cards: [{ id: cardId, card }]
        })
      ])
    const saved = Schema.decodeUnknownSync(Schema.toCodecJson(SavedSuggestion))({
      recipe: {
        id: recipeIds.syrnyky,
        revisionId: "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        revisionNumber: 1,
        version: 1,
        content: card.content,
        image: null,
        authorId: marta.id,
        revisedAt: "2026-12-30T10:00:00.000Z"
      },
      checkpointId: planIds.checkpoint
    })
    const saveSuggestion = vi.fn(() => Effect.succeed(saved))
    const undo = vi.fn(() =>
      Effect.succeed({ undoCheckpointId: AgentCheckpointId.make(planIds.checkpoint), cart: Option.none() })
    )
    const { router } = renderApp(`/chat?thread=${planIds.thread}`, {
      api: fakeApi({ messages, saveSuggestion, undo })
    })
    const user = userEvent.setup()

    expect(await screen.findByRole("heading", { name: "Buttered beets" })).toBeDefined()
    // The Recipe's words are read in its language, and the card's buttons in the app's.
    expect(screen.getByRole("heading", { name: "Buttered beets" }).getAttribute("lang")).toBe("en")
    expect(screen.getByRole("button", { name: "Save" }).closest("article[lang], article [lang]")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Open “Buttered beets”" }))
    expect(router.state.location.pathname).toBe(`/chat/suggestions/${planIds.thread}/${cardId}`)
    expect(await screen.findByRole("button", { name: "400 g Beetroot" })).toBeDefined()
    await user.click(screen.getByRole("button", { name: "More servings" }))
    expect(screen.getByRole("button", { name: "600 g Beetroot" })).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(saveSuggestion).toHaveBeenCalledWith(cardId)
    expect(await screen.findByRole("button", { name: "Saved" })).toBeDefined()

    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(await screen.findByRole("button", { name: "Save" })).toBeDefined()
  })

  it("opens from its own URL, which survives a reload", async () => {
    const messages = () =>
      Effect.succeed([
        Schema.decodeUnknownSync(Schema.toCodecJson(ChatHistoryMessage))({
          author: "agent",
          text: "A quick one.",
          at: "2026-12-30T10:00:00.000Z",
          holdsImported: false,
          photos: [],
          cards: [{ id: cardId, card }]
        })
      ])
    renderApp(`/chat/suggestions/${planIds.thread}/${cardId}`, { api: fakeApi({ messages }) })
    expect(await screen.findByRole("heading", { name: "Buttered beets" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Start cooking" })).toBeDefined()
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()
  })
})

describe("a saved recipe's card", () => {
  const card = {
    _tag: "Recipe",
    recipeId: recipeIds.syrnyky,
    revisionId: "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    content: {
      title: "Buttered beets",
      locale: "en",
      servings: 2,
      ingredients: [
        { name: "Beetroot", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
      ],
      steps: [{ text: "Cook the beetroot until tender.", timerSeconds: null }]
    },
    photo: null
  }

  it("puts the recipe on the week from the card", async () => {
    const messages = () =>
      Effect.succeed([
        Schema.decodeUnknownSync(Schema.toCodecJson(ChatHistoryMessage))({
          author: "agent",
          text: "Here it is.",
          at: "2026-12-30T10:00:00.000Z",
          holdsImported: false,
          photos: [],
          cards: [{ id: cardId, card }]
        })
      ])
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() =>
      Effect.succeed({ checkpointId: AgentCheckpointId.make(planIds.checkpoint) })
    )
    renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages, putSlots }) })
    const user = userEvent.setup()

    await user.click(await screen.findByRole("button", { name: "Add to plan" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "Meal" }), "lunch")
    await user.click(screen.getByRole("button", { name: "Add" }))

    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({
      _tag: "Add",
      meal: "lunch",
      recipeId: Option.some(recipeIds.syrnyky),
      servings: 2
    })
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
  })

  it("leads back from its page to the chat it lies in, and from the library to the library", async () => {
    const messages = () =>
      Effect.succeed([
        Schema.decodeUnknownSync(Schema.toCodecJson(ChatHistoryMessage))({
          author: "agent",
          text: "Here it is.",
          at: "2026-12-30T10:00:00.000Z",
          holdsImported: false,
          photos: [],
          cards: [{ id: cardId, card }]
        })
      ])
    const { router } = renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages }) })
    const user = userEvent.setup()

    await user.click(await screen.findByRole("button", { name: "Open “Buttered beets”" }))
    await screen.findByRole("button", { name: "More" })
    await user.click(screen.getByRole("button", { name: "Chef" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/chat")
    })
    expect(router.state.location.search).toEqual({ thread: planIds.thread })

    await user.click(screen.getByRole("button", { name: "Recipes" }))
    await user.click(await screen.findByRole("button", { name: /Syrnyky/ }))
    await screen.findByRole("button", { name: "More" })
    await user.click(screen.getByRole("button", { name: "Back to recipes" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/recipes")
    })
  })
})

describe("sharing a chat", () => {
  it("shares the Member's own thread with the Household", async () => {
    const shareThread = vi.fn(() => Effect.succeed({ ...thread, sharedWithHousehold: true }))
    renderApp("/chat", { api: fakeApi({ threads: Effect.succeed([thread]), shareThread }) })
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Chats" }))
    await user.click(await screen.findByRole("switch", { name: 'Share "Dinner ideas" with the Household' }))
    expect(shareThread).toHaveBeenCalledWith(thread.id, true)
    expect(await screen.findByText("Shared with the Household")).toBeDefined()
  })
})

describe("a message longer than the server takes", () => {
  it("stays in the composer, with the reason", async () => {
    const turn = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    renderApp("/chat", { api: fakeApi({ turn }) })
    const user = userEvent.setup()
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })
    await user.click(box)
    await user.paste("a".repeat(20_001))
    await user.click(screen.getByRole("button", { name: "Send" }))
    expect(await screen.findByText("That message is too long. Send it in smaller parts.")).toBeDefined()
    expect(box.value).toHaveLength(20_001)
    expect(turn).not.toHaveBeenCalled()
  })
})

describe("a chat turn", () => {
  it("says when the connection dropped, and loads the chat again on request", async () => {
    const messages = vi.fn(() => Effect.succeed([]))
    const turn = () =>
      Stream.concat(
        Stream.fromIterable([event({ _tag: "TextDelta", text: "Borshch" })]),
        Stream.fail(new ApiUnavailable({ cause: "stream" }))
      )
    renderApp("/chat", { api: fakeApi({ turn, messages }) })
    const user = await send("Plan dinner")
    expect(await screen.findByText("The connection dropped before the reply finished.")).toBeDefined()
    const asked = messages.mock.calls.length
    await user.click(screen.getByRole("button", { name: "Reload the chat" }))
    await waitFor(() => {
      expect(messages).toHaveBeenCalledTimes(asked + 1)
    })
    expect(screen.queryByText("The connection dropped before the reply finished.")).toBeNull()
  })

  it("keeps a message that got no answer, and sends it again on Retry", async () => {
    let attempts = 0
    const turn = vi.fn(() => {
      attempts += 1
      return attempts === 1
        ? Stream.fail(new ApiUnavailable({ cause: "offline" }))
        : Stream.fromIterable([event({ _tag: "TextDelta", text: "Borshch." }), event({ _tag: "Done" })])
    })
    renderApp("/chat", { api: fakeApi({ turn }) })
    const user = await send("Plan dinner")
    expect(await screen.findByText("Couldn't send the message.")).toBeDefined()
    const log = within(screen.getByRole("log"))
    expect(log.getByText("Plan dinner")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Borshch.")).toBeDefined()
    expect(screen.queryByText("Couldn't send the message.")).toBeNull()
    expect(log.getAllByText("Plan dinner")).toHaveLength(1)
  })

  it("says at the message that it was not sent when no chat could be started", async () => {
    const turn = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    const createThread = Effect.fail(new ApiUnavailable({ cause: "offline" }))
    renderApp("/chat", { api: fakeApi({ createThread, turn }) })
    await send("Plan dinner")
    expect(await screen.findByText("Couldn't send the message.")).toBeDefined()
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined()
    expect(turn).not.toHaveBeenCalled()
  })

  it("names a reply that was cut short", async () => {
    const turn = () => Stream.fromIterable([event({ _tag: "Failed", reason: "replyIncomplete" })])
    renderApp("/chat", { api: fakeApi({ turn }) })
    await send("Plan dinner")
    expect(await screen.findByText("The reply was cut short. Ask again.")).toBeDefined()
  })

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
    const reply = (await screen.findByText("Borshch on Monday.")).closest("[aria-live]")
    expect(reply?.getAttribute("aria-live")).toBe("polite")
    expect(reply?.getAttribute("aria-busy")).toBe("true")
    expect(scroll.mock.calls.length).toBe(scrolls)

    push({ _tag: "ToolFinished", callId: "a", tool: "set_meal_slot", outcome: "succeeded" })
    push({ _tag: "Checkpoint", checkpointId: planIds.checkpoint })
    push({ _tag: "Done" })
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
    expect(reply?.getAttribute("aria-busy")).toBe("false")
  })

  it("applies a proposed change only when the Member taps it", async () => {
    const apply = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    const action = { tool: "delete_recipe", input: { id: planIds.recipe, version: 1 } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    renderApp("/chat", { api: fakeApi({ turn, apply }), kitchen: planKitchen() })
    const user = await send("Delete borshch")
    const button = await screen.findByRole("button", { name: "Delete recipe “Borshch”" })
    expect(apply).not.toHaveBeenCalled()
    await user.click(button)
    expect(apply).toHaveBeenCalledWith(action, Option.none())
    expect(await screen.findByText("Applied")).toBeDefined()
    expect(screen.queryByText("Nothing has changed yet. The button below applies it.")).toBeNull()
  })

  it("offers a waiting proposal again after a reload, and names its card in the tap", async () => {
    const apply = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    const action = { tool: "delete_recipe", input: { id: planIds.recipe, version: 1 } }
    const gone = { tool: "delete_recipe", input: { id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3aff", version: 1 } }
    const history = [
      Schema.decodeUnknownSync(ChatHistoryMessage)({
        author: "agent",
        text: "Tap to delete.",
        at: "2027-01-01T10:00:00Z",
        holdsImported: true,
        cards: [
          { id: cardId, card: { _tag: "Proposal", action, state: "waiting" } },
          {
            id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02",
            card: { _tag: "Proposal", action: gone, state: "waiting" }
          }
        ]
      })
    ]
    renderApp(`/chat?thread=${planIds.thread}`, {
      api: fakeApi({ apply, messages: () => Effect.succeed(history) }),
      kitchen: planKitchen()
    })
    await userEvent.click(await screen.findByRole("button", { name: "Delete recipe “Borshch”" }))
    expect(apply).toHaveBeenCalledWith(action, Option.some(cardId))
    // The other names a Recipe that is no longer there.
    expect(screen.queryByText("The app can't show what this would change, so it can't be applied here.")).toBeNull()
  })

  it("says a tapped import has started and links to its progress", async () => {
    const job = "7d8e9f0a-1b2c-4d3e-8f40-516273849506"
    const action = { tool: "import_recipe_from_url", input: { url: "https://example.org/borshch" } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    const apply = () =>
      Stream.fromIterable([
        event({ _tag: "Card", id: cardId, card: { _tag: "ImportJob", jobId: job } }),
        event({ _tag: "Done" })
      ])
    const { router } = renderApp("/chat", { api: fakeApi({ turn, apply }) })
    const user = await send("Import this")
    await user.click(await screen.findByRole("button", { name: /example\.org/u }))
    expect(await screen.findByText("Recipe import started")).toBeDefined()
    expect(screen.queryByText("Applied")).toBeNull()
    await user.click(screen.getByRole("button", { name: "See import progress" }))
    await waitFor(() => {
      expect(router.state.location.href).toContain(job)
    })
  })

  it("says where the Recipe will appear when a tapped import names no job", async () => {
    const action = { tool: "import_recipe_from_url", input: { url: "https://example.org/borshch" } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    const apply = () => Stream.fromIterable([event({ _tag: "Done" })])
    renderApp("/chat", { api: fakeApi({ turn, apply }) })
    const user = await send("Import this")
    await user.click(await screen.findByRole("button", { name: /example\.org/u }))
    expect(await screen.findByText("The Recipe will appear in Recipes when it's ready.")).toBeDefined()
  })

  it("names the recipe to delete in Ukrainian", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk-UA"])
    const action = { tool: "delete_recipe", input: { id: planIds.recipe, version: 1 } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    renderApp("/chat", {
      api: fakeApi({ turn, me: Effect.succeed({ ...marta, locale: "uk" }) }),
      kitchen: planKitchen()
    })
    await userEvent.click(await screen.findByRole("button", { name: "Що приготувати за 30 хвилин?" }))
    expect(await screen.findByRole("button", { name: "Видалити рецепт «Borshch»" })).toBeDefined()
  })

  it("keeps the tapped words once the recipe is gone", async () => {
    let deleted = false
    const apply = () =>
      Stream.suspend(() => {
        deleted = true
        return Stream.fromIterable([
          event({ _tag: "Checkpoint", checkpointId: planIds.checkpoint }),
          event({ _tag: "Done" })
        ])
      })
    const action = { tool: "delete_recipe", input: { id: planIds.recipe, version: 1 } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    const library = Effect.suspend(() => Effect.succeed(deleted ? [] : recipes))
    renderApp("/chat", { api: fakeApi({ turn, apply }), kitchen: fakeKitchen({ recipes: { list: () => library } }) })
    const user = await send("Delete borshch")
    await user.click(await screen.findByRole("button", { name: "Delete recipe “Borshch”" }))
    await user.click(screen.getByRole("button", { name: "Profile" }))
    await user.click(screen.getByRole("button", { name: "Chat" }))
    expect(await screen.findByText("Delete recipe “Borshch”")).toBeDefined()
    expect(screen.getByText("Applied")).toBeDefined()
  })

  it("offers no button for a change it cannot name", async () => {
    const action = { tool: "revert_checkpoint", input: { checkpointId: planIds.checkpoint } }
    const turn = () => Stream.fromIterable([event({ _tag: "Proposal", action }), event({ _tag: "Done" })])
    renderApp("/chat", { api: fakeApi({ turn }) })
    await send("Undo that")
    expect(
      await screen.findByText("The app can't show what this would change, so it can't be applied here.")
    ).toBeDefined()
    expect(screen.getAllByRole("button").map((button) => button.textContent)).not.toContain("Apply")
  })

  it("offers Undo on earlier replies after a reload, and says when it can't go through", async () => {
    const other = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3aa1"
    const reply = (text: string, changes: readonly unknown[]) =>
      chatMessage({ author: "agent", text, at: "2027-01-01T10:00:00Z", holdsImported: false, cards: [], changes })
    const history = [
      reply("Renamed borshch.", [{ checkpointId: planIds.checkpoint, of: { _tag: "Turn" }, standing: "ready" }]),
      reply("Planned dinner.", [{ checkpointId: other, of: { _tag: "Turn" }, standing: "changedSince" }]),
      // Kept before replies kept their checkpoint.
      reply("Saved the note.", [])
    ]
    const undo = vi.fn(() => Effect.succeed({ undoCheckpointId: AgentCheckpointId.make(other), cart: Option.none() }))
    renderApp(`/chat?thread=${planIds.thread}`, { api: fakeApi({ messages: () => Effect.succeed(history), undo }) })
    const user = userEvent.setup()

    expect(await screen.findByText("Something has changed since, so this can't be undone here.")).toBeDefined()
    const buttons = screen.getAllByRole("button", { name: "Undo" })
    expect(buttons).toHaveLength(2)
    await user.click(buttons[0] ?? document.body)
    expect(undo).toHaveBeenCalledWith(planIds.checkpoint)
    expect(await screen.findByText("Undone")).toBeDefined()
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
    expect(
      await screen.findByText("refood вичерпав свій ліміт запитів до ШІ. Ви тут ні до чого. Спробуйте пізніше.")
    ).toBeDefined()
  })

  it("renders assistant replies as formatted Markdown while keeping member messages plain text", async () => {
    const turn = () =>
      Stream.fromIterable([
        event({ _tag: "TextDelta", text: "## Dinner\n\n- **Borshch** with " }),
        event({ _tag: "TextDelta", text: "[recipe](https://example.org/borshch)\n- Use `silpo_add_cart_products`" }),
        event({ _tag: "Done" })
      ])
    renderApp("/chat", { api: fakeApi({ turn }) })
    await send("**raw** - not a list")

    expect(await screen.findByRole("heading", { name: "Dinner" })).toBeDefined()
    const strong = await screen.findByText("Borshch")
    expect(strong.tagName).toBe("STRONG")
    const link = screen.getByRole("link", { name: "recipe" })
    expect(link.getAttribute("href")).toBe("https://example.org/borshch")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(screen.getByText("silpo_add_cart_products").tagName).toBe("CODE")

    const sent = screen.getByText("**raw** - not a list")
    expect(sent.tagName).toBe("P")
    expect(sent.querySelector("strong")).toBeNull()
  })
})

describe("while the chef works", () => {
  it("says so once, shows a line until the reply is over, and leaves no line behind", async () => {
    const events = await Effect.runPromise(Queue.unbounded<AgentEvent>())
    renderApp("/chat", { api: fakeApi({ turn: () => Stream.fromQueue(events) }) })
    await send("Dinner?")
    const announced = screen.getByText("The chef is working on it")
    expect(announced.getAttribute("role")).toBe("status")
    await waitFor(() => {
      expect(document.querySelector("[data-thinking] [data-simmer]")).not.toBeNull()
    })
    await Effect.runPromise(Queue.offer(events, event({ _tag: "ToolStarted", callId: "a", tool: "get_weekly_plan" })))
    expect(await screen.findByText("Checking the plan")).toBeDefined()
    expect(screen.queryByText("Looking at the plan")).toBeNull()
    await Effect.runPromise(Queue.offer(events, event({ _tag: "TextDelta", text: "Borshch." })))
    await waitFor(() => {
      expect(document.querySelector("[data-thinking]")).toBeNull()
    })
    await Effect.runPromise(Queue.offer(events, event({ _tag: "Done" })))
    await waitFor(() => {
      expect(announced.textContent).toBe("")
    })
    expect(document.querySelector("[data-thinking]")).toBeNull()
  })
})

describe("a recipe while the chef writes it", () => {
  const card = {
    _tag: "Suggestion",
    content: { title: "Green borshch", locale: "en", servings: 2, ingredients: [], steps: [] },
    photo: null,
    savedAs: null
  }
  const id = "5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f71"

  it("stands as a card with its title until the card takes its place, and leaves no chip", async () => {
    const events = await Effect.runPromise(Queue.unbounded<AgentEvent>())
    const offer = (next: unknown) => Effect.runPromise(Queue.offer(events, event(next)))
    const call = (callId: string, outcome: "failed" | "succeeded") => [
      { _tag: "ToolStarted", callId, tool: "suggest_recipe" },
      { _tag: "ToolFinished", callId, tool: "suggest_recipe", outcome }
    ]
    renderApp("/chat", { api: fakeApi({ turn: () => Stream.fromQueue(events) }) })
    await send("Dinner?")

    await offer({ _tag: "Writing", id, title: "Green borshch" })
    const placeholder = await screen.findByRole("article", { name: "Green borshch" })
    expect(placeholder.getAttribute("aria-busy")).toBe("true")
    expect(placeholder.querySelector("[data-simmer]")).not.toBeNull()
    expect(document.querySelector("[data-thinking]")).toBeNull()

    for (const next of call("a", "failed")) await offer(next)
    for (const next of call("b", "succeeded")) await offer(next)
    await offer({ _tag: "Card", id, card })
    await offer({ _tag: "Done" })

    await waitFor(() => {
      expect(document.querySelector("[data-writing]")).toBeNull()
    })
    expect(screen.getAllByRole("article", { name: "Green borshch" })).toHaveLength(1)
    expect(screen.queryByText("Writing a recipe")).toBeNull()
  })
})
