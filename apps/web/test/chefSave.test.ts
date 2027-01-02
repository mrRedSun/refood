import { AgentCheckpointId, AgentEvent } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  changedWithoutCard,
  conversationReducer,
  type Conversation,
  type ConversationAction
} from "../src/features/chat/model/turn.ts"

const event = Schema.decodeUnknownSync(AgentEvent)
const cardId = "00000000-0000-4000-8000-000000000001"
const recipeId = "00000000-0000-4000-8000-000000000002"
const checkpointId = "00000000-0000-4000-8000-000000000003"

const suggested = event({
  _tag: "Card",
  id: cardId,
  card: {
    _tag: "Suggestion",
    content: { title: "Borshch", locale: "en", servings: 2, ingredients: [], steps: [] },
    photo: null,
    savedAs: null
  }
})
const saved = event({ _tag: "SuggestionSaved", cardId, recipeId })
const checkpoint = event({ _tag: "Checkpoint", checkpointId })

const after = (...actions: readonly ConversationAction[]) => actions.reduce<Conversation>(conversationReducer, [])

const ask = (key: number): ConversationAction => ({ _tag: "Sent", key, text: "Borshch?", photos: [], at: 0, seed: 1 })
const got = (key: number, next: AgentEvent): ConversationAction => ({ _tag: "Event", key, event: next, at: 0 })

const savedAs = (state: Conversation) =>
  state.flatMap((entry) =>
    entry._tag === "Agent"
      ? entry.turn.cards.flatMap(({ card }) =>
          card._tag === "Suggestion" ? [Option.getOrNull(card.savedAs)] : ["not a suggestion"]
        )
      : []
  )

describe("a suggestion the chef saves", () => {
  const conversation = [ask(0), got(1, suggested), ask(2), got(3, saved), got(3, checkpoint)]

  it("shows as saved on the earlier reply's card, with no second card", () => {
    expect(savedAs(after(...conversation))).toEqual([recipeId])
  })

  it("is unsaved again once that reply's change is undone", () => {
    const undone = after(...conversation, {
      _tag: "UndoChanged",
      key: 3,
      checkpointId: AgentCheckpointId.make(checkpointId),
      undo: { _tag: "Undone", cart: Option.none() }
    })
    expect(savedAs(undone)).toEqual([null])
  })
})

describe("the dishes a change named", () => {
  it("are kept with the call that changed them", () => {
    const changes = [{ kind: "changed", dish: "Borshch", date: "2027-01-02" }]
    const state = after(
      ask(0),
      got(1, event({ _tag: "ToolStarted", callId: "a", tool: "set_meal_slot" })),
      got(1, event({ _tag: "ToolFinished", callId: "a", tool: "set_meal_slot", outcome: "succeeded", changes }))
    )
    const entry = state[1]
    expect(entry?._tag === "Agent" ? entry.turn.tools[0]?.changes.map((change) => change.dish) : []).toEqual([
      "Borshch"
    ])
    expect(entry?._tag === "Agent" ? changedWithoutCard(entry.turn) : ["?"]).toEqual([])
  })
})
