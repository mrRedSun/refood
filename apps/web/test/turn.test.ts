import {
  AgentCheckpointId,
  AgentEvent,
  ChatCardId,
  ChatHistoryMessage,
  CheckpointNotUndoable,
  UndoConflict
} from "@refood/domain"
import { DateTime, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  cardChange,
  cardsWithoutPhoto,
  changedWithoutCard,
  conversationReducer,
  isStreaming,
  type Conversation
} from "../src/features/chat/model/turn.ts"
import { undoStateOf } from "../src/features/undo/undo.ts"
import { recipeIds } from "./kitchen.ts"
import { planIds } from "./planFixtures.ts"

const event = Schema.decodeUnknownSync(AgentEvent)
const sent = conversationReducer([], { _tag: "Sent", key: 0, text: "Plan dinner", photos: [], at: 0, seed: 1 })
const after = (state: Conversation, ...events: readonly unknown[]) =>
  events.reduce<Conversation>(
    (current, next) => conversationReducer(current, { _tag: "Event", key: 1, event: event(next), at: 100 }),
    state
  )
const turnOf = (state: Conversation) => {
  const entry = state[1]
  if (entry?._tag !== "Agent") throw new Error("no reply")
  return entry.turn
}

describe("conversationReducer", () => {
  it("joins deltas, follows tools and keeps the checkpoint for Undo", () => {
    const state = after(
      sent,
      { _tag: "TextDelta", text: "Done, " },
      { _tag: "ToolStarted", callId: "a", tool: "set_meal_slot" },
      { _tag: "ToolFinished", callId: "a", tool: "set_meal_slot", outcome: "succeeded" },
      { _tag: "TextDelta", text: "Borshch on Monday." },
      { _tag: "Checkpoint", checkpointId: planIds.checkpoint },
      { _tag: "Done" }
    )
    const turn = turnOf(state)
    expect(turn.text).toBe("Done, Borshch on Monday.")
    expect(turn.status._tag).toBe("Done")
    expect(Option.isSome(turn.recorded)).toBe(true)
    expect(changedWithoutCard(turn)).toEqual(["set_meal_slot"])
    expect(isStreaming(state)).toBe(false)
  })

  it("marks a cut stream as lost, and leaves a finished one alone", () => {
    const cut = conversationReducer(sent, { _tag: "Cut", key: 1, how: "connectionLost" })
    expect(turnOf(cut).status).toEqual({ _tag: "Failed", reason: "connectionLost" })
    const done = conversationReducer(after(sent, { _tag: "Done" }), { _tag: "Cut", key: 1, how: "stopped" })
    expect(turnOf(done).status._tag).toBe("Done")
  })
})

describe("changedWithoutCard", () => {
  it("lists no Silpo read as a change", () => {
    const reads = ["silpo_get_cart", "silpo_search_products", "silpo_compare_cart_with_plan"]
    const state = after(
      sent,
      ...reads.flatMap((tool) => [
        { _tag: "ToolStarted", callId: tool, tool },
        { _tag: "ToolFinished", callId: tool, outcome: "succeeded", tool }
      ])
    )

    expect(changedWithoutCard(turnOf(state))).toEqual([])
  })
})

describe("a message that got no answer", () => {
  it("is marked unsent without its empty reply, and can be taken out", () => {
    const failed = conversationReducer(sent, { _tag: "NotSent", key: 0, problem: "failed" })
    expect(failed).toEqual([{ _tag: "Member", key: 0, text: "Plan dinner", photos: [], delivery: "failed" }])
    expect(isStreaming(failed)).toBe(false)
    expect(conversationReducer(failed, { _tag: "Dropped", key: 0 })).toEqual([])
  })
})

describe("undoStateOf", () => {
  const id = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)

  it("reads a conflict, an earlier undo and a success", () => {
    expect(undoStateOf({ _tag: "Err", error: new UndoConflict({ changedSince: [] }) })).toEqual({
      _tag: "Failed",
      reason: "conflict"
    })
    expect(undoStateOf({ _tag: "Err", error: new CheckpointNotUndoable({ state: "Undone" }) })._tag).toBe("Undone")
    expect(undoStateOf({ _tag: "Ok", value: { undoCheckpointId: id, cart: Option.none() } })._tag).toBe("Undone")
  })
})

describe("a suggestion saved before its photo arrived", () => {
  const cardId = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c01"
  const card = (photo: unknown) => ({
    _tag: "Card",
    id: cardId,
    card: {
      _tag: "Suggestion",
      content: { title: "Soup", locale: "en", servings: 2, ingredients: [], steps: [] },
      photo,
      savedAs: null
    }
  })

  it("stays saved when the card comes again with the photo", () => {
    const shown = after(sent, card(null))
    const saved = conversationReducer(shown, {
      _tag: "CardSaved",
      key: 1,
      cardId: ChatCardId.make(cardId),
      recipeId: recipeIds.syrnyky,
      checkpointId: Option.none()
    })
    const again = after(
      saved,
      card({ mediaId: planIds.checkpoint, source: "openverse", license: "CC0", sourceUrl: null, author: null })
    )
    const shownCard = turnOf(again).cards[0]?.card
    if (shownCard?._tag !== "Suggestion") throw new Error("no suggestion")
    expect(shownCard.savedAs).toEqual(Option.some(recipeIds.syrnyky))
    expect(Option.isSome(shownCard.photo)).toBe(true)
  })
})

describe("a photo found after the reply", () => {
  const cardId = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02")
  const suggestion = (photo: unknown) => ({
    _tag: "Card",
    id: cardId,
    card: {
      _tag: "Suggestion",
      content: { title: "Soup", locale: "en", servings: 2, ingredients: [], steps: [] },
      photo,
      savedAs: null
    }
  })
  const found = { mediaId: planIds.checkpoint, source: "openverse", license: "CC0", sourceUrl: null, author: null }

  it("reaches the open card, and nothing else on screen changes", () => {
    const shown = after(sent, suggestion(null), { _tag: "TextDelta", text: "Here." }, { _tag: "Done" })
    expect(cardsWithoutPhoto(shown)).toEqual([cardId])
    const late = event(suggestion(found))
    if (late._tag !== "Card") throw new Error("no card")
    const read = conversationReducer(shown, {
      _tag: "PhotosRead",
      messages: [
        {
          author: "agent",
          text: "",
          at: DateTime.makeUnsafe(0),
          holdsImported: false,
          photos: [],
          cards: [late],
          changes: []
        }
      ]
    })
    expect(cardsWithoutPhoto(read)).toEqual([])
    expect(turnOf(read).text).toBe("Here.")
  })
})

describe("a Recipe being written", () => {
  const id = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02"
  const writing = (title: string) => ({ _tag: "Writing", id, title })

  it("holds one place, under the title it has now", () => {
    const state = after(sent, writing("Omelette"), writing("Better omelette"))
    expect(turnOf(state).writing).toEqual([{ id, title: "Better omelette" }])
  })

  it("loses its place when the reply ends, fails or is stopped without a card", () => {
    const waiting = after(sent, writing("Omelette"))
    for (const state of [
      after(waiting, { _tag: "Done" }),
      after(waiting, { _tag: "Failed", reason: "timedOut" }),
      conversationReducer(waiting, { _tag: "Cut", key: 1, how: "stopped" })
    ]) {
      expect(turnOf(state).writing).toEqual([])
    }
  })
})

describe("what an answer changed", () => {
  const id = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c03"
  const card = { _tag: "Card", id, card: { _tag: "KitchenNote", noteId: planIds.checkpoint, text: "No dill." } }
  const run = (callId: string, tool: string) => [
    { _tag: "ToolStarted", callId, tool },
    card,
    { _tag: "ToolFinished", callId, tool, outcome: "succeeded" }
  ]
  const change = (...events: readonly unknown[]) => cardChange(turnOf(after(sent, ...events)), ChatCardId.make(id))

  it("leaves out what was only read, and names a photo change as one", () => {
    expect(change(...run("a", "get_recipe"))).toBe("none")
    expect(change(...run("a", "get_recipe"), ...run("b", "set_recipe_photo"))).toBe("photo")
    expect(change(...run("a", "update_recipe"), ...run("b", "set_recipe_photo"), ...run("c", "get_recipe"))).toBe(
      "other"
    )
  })

  it("lists no read among the changes that show no card", () => {
    const turn = turnOf(after(sent, ...run("a", "find_recipe_photos"), ...run("b", "set_recipe_photo")))
    expect(changedWithoutCard(turn)).toEqual([])
  })
})

describe("a thread read back", () => {
  const turnCheckpoint = AgentCheckpointId.make(planIds.checkpoint)
  const saveCheckpoint = AgentCheckpointId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3bb1")
  const tapCheckpoint = AgentCheckpointId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3bb2")
  const ownSave = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3bc1")
  const chefSave = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3bc2")
  const tapped = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3bc3")
  const suggestion = (id: ChatCardId) => ({
    id,
    card: {
      _tag: "Suggestion",
      content: {
        title: "Syrnyky",
        locale: "en",
        servings: 2,
        ingredients: [],
        steps: [{ text: "Fry.", timerSeconds: null }]
      },
      photo: null,
      savedAs: recipeIds.syrnyky
    }
  })
  const history = Schema.decodeUnknownSync(Schema.Array(ChatHistoryMessage))([
    { author: "member", text: "Plan dinner", at: "2027-01-01T10:00:00Z", holdsImported: false, cards: [] },
    {
      author: "agent",
      text: "Planned, and saved syrnyky.",
      at: "2027-01-01T10:00:01Z",
      holdsImported: false,
      cards: [suggestion(ownSave), suggestion(chefSave)],
      changes: [
        { checkpointId: turnCheckpoint, of: { _tag: "Turn" }, standing: "ready" },
        { checkpointId: saveCheckpoint, of: { _tag: "Save", cardId: ownSave }, standing: "undone" },
        // The chef saved this one inside the turn, so the turn's Undo takes it back.
        { checkpointId: turnCheckpoint, of: { _tag: "Save", cardId: chefSave }, standing: "ready" }
      ]
    },
    {
      author: "agent",
      text: "Tap to delete.",
      at: "2027-01-01T10:00:02Z",
      holdsImported: true,
      cards: [
        { id: tapped, card: { _tag: "Proposal", action: { tool: "delete_recipe", input: {} }, state: "applied" } }
      ],
      changes: [{ checkpointId: tapCheckpoint, of: { _tag: "Applied", cardId: tapped }, standing: "changedSince" }]
    },
    {
      author: "agent",
      text: "Kept before checkpoints were.",
      at: "2027-01-01T10:00:03Z",
      holdsImported: false,
      cards: []
    }
  ])
  const state = conversationReducer([], { _tag: "Loaded", messages: history })
  const turns = state.flatMap((entry) => (entry._tag === "Agent" ? [entry.turn] : []))

  it("offers each reply's Undo where it stands", () => {
    expect(turns.map((turn) => Option.map(turn.recorded, ({ undo }) => undo._tag))).toEqual([
      Option.some("Ready"),
      Option.none(),
      Option.none()
    ])
  })

  it("gives a suggestion's own save its Undo, and leaves the chef's save to the turn", () => {
    expect(turns[0]?.cardWrites).toEqual([
      { cardId: ownSave, recorded: { checkpointId: saveCheckpoint, undo: { _tag: "Undone", cart: Option.none() } } }
    ])
    expect(turns[0]?.chefSaved).toEqual([chefSave])
    const undone = conversationReducer(state, {
      _tag: "UndoChanged",
      key: 1,
      checkpointId: turnCheckpoint,
      undo: { _tag: "Undone", cart: Option.none() }
    })
    const card = undone
      .flatMap((entry) => (entry._tag === "Agent" ? entry.turn.cards : []))
      .find((c) => c.id === chefSave)
    expect(card?.card._tag === "Suggestion" ? card.card.savedAs : undefined).toEqual(Option.none())
  })

  it("keeps a tapped proposal applied, with why its Undo can't go through", () => {
    expect(turns[1]?.proposals.map((proposal) => [proposal.status, proposal.recorded])).toEqual([
      ["applied", Option.some({ checkpointId: tapCheckpoint, undo: { _tag: "Failed", reason: "changedSince" } })]
    ])
  })
})
