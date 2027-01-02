import {
  type AgentCheckpointId,
  type AgentEvent,
  type AgentFailure,
  type ChatCard,
  ChatCardId,
  type ChatHistoryMessage,
  type ChatMessage,
  type ChatPhotoId,
  type ImportJobId,
  type PantryPhotoApplied,
  type ProposedAction,
  type RecipeId,
  type DishChange,
  waitingProposals,
  type CartPreview,
  type StandingChange,
  type WeekDraftApplied
} from "@refood/domain"
import { Option, Schema } from "effect"
import { readyToUndo, undoStateOfStanding, type UndoState } from "../../undo/undo.ts"
import type { ShownPhoto } from "../photos.ts"
import type { Description } from "../proposal.ts"

export type ToolOutcome = Extract<AgentEvent, { readonly _tag: "ToolFinished" }>["outcome"]

export interface ToolRun {
  readonly callId: string
  readonly tool: string
  readonly outcome: Option.Option<ToolOutcome>
  /** The dishes it changed. */
  readonly changes: readonly DishChange[]
}

export type TurnStatus =
  /** `sentAt` and `arrivedAt` (the last text or card) are the page's clock; `seed` orders the chef's lines. */
  | {
      readonly _tag: "Streaming"
      readonly sentAt: number
      readonly seed: number
      readonly arrivedAt: Option.Option<number>
    }
  | { readonly _tag: "Done" }
  | { readonly _tag: "Failed"; readonly reason: AgentFailure | "connectionLost" }
  | { readonly _tag: "Stopped" }

/** What one checkpoint changed, with where its Undo stands. */
export interface Recorded {
  readonly checkpointId: AgentCheckpointId
  readonly undo: UndoState
}

export type ProposalStatus = "open" | "applying" | "applied" | "failed"

export interface Proposal {
  /** What a cart change showed of its products when it was proposed. */
  readonly cart: Option.Option<CartPreview>
  readonly action: ProposedAction
  /** The card that keeps it, which a tap names; none when it was not kept. */
  readonly cardId: Option.Option<ChatCardId>
  /** Read back with the thread; one that no longer fits what there is now is not shown. */
  readonly restored: boolean
  readonly status: ProposalStatus
  /** The words of the button the Member tapped, which the applied change keeps. */
  readonly tapped: Option.Option<Description>
  /** The tapped change is a call of its own, with its own Undo. */
  readonly recorded: Option.Option<Recorded>
  /** The ImportJob a tapped import started, whose progress the Member can open. */
  readonly importJob: Option.Option<ImportJobId>
}

export interface CardWrite {
  readonly cardId: ChatCardId
  readonly recorded: Recorded
}

export interface Writing {
  readonly id: ChatCardId
  readonly title: string
}

export interface AgentTurn {
  readonly text: string
  readonly status: TurnStatus
  readonly tools: readonly ToolRun[]
  /** The tool that showed each card, by card id, where one was running: a write before a read. */
  readonly shownBy: Readonly<Record<string, string>>
  /** The Recipes being written, each holding the place of the card that will take its id. */
  /** How far a cart is filled, once the chef has put something in it. */
  readonly progress: Option.Option<{ readonly done: number; readonly total: number }>
  readonly writing: readonly Writing[]
  /** In the order first shown; a card shown again under its id replaces itself. */
  readonly cards: readonly ChatCard[]
  /** The cards of this reply whose own tap wrote something, a save or a photo's changes, each with its Undo. */
  readonly cardWrites: readonly CardWrite[]
  readonly proposals: readonly Proposal[]
  /** The suggestions the chef saved in this reply's own checkpoint, from this reply or an earlier one. */
  readonly chefSaved: readonly ChatCardId[]
  readonly recorded: Option.Option<Recorded>
  /** Whether the reply can carry imported content, as the thread's history says. */
  readonly imported: boolean
}

/** What happens to a proposal: the Member's tap, the events of the call it starts, and its end. */
export type ProposalSignal = AgentEvent | { readonly _tag: "Tapped"; readonly description: Description } | "cut"

/** Why a message did not reach the chef. `failed` says no more than that. */
export type SendProblem = "failed" | "unreachable" | "unsupported" | "tooLarge" | "tooManyUnsent" | "photoGone" | "busy"

export type Entry =
  | {
      readonly _tag: "Member"
      readonly key: number
      readonly text: string
      readonly photos: readonly ShownPhoto[]
      readonly delivery: "sent" | SendProblem
    }
  | { readonly _tag: "Agent"; readonly key: number; readonly turn: AgentTurn }

export type Conversation = readonly Entry[]

const emptyReply: Omit<AgentTurn, "status"> = {
  text: "",
  tools: [],
  progress: Option.none(),
  writing: [],
  cards: [],
  shownBy: {},
  cardWrites: [],
  proposals: [],
  chefSaved: [],
  recorded: Option.none(),
  imported: false
}

export type ConversationAction =
  | { readonly _tag: "Loaded"; readonly messages: readonly ChatHistoryMessage[] }
  /** The thread as the server has it now, read for photos that were found after their cards. */
  | { readonly _tag: "PhotosRead"; readonly messages: readonly ChatMessage[] }
  /** The Member's message takes `key`, and the reply to it `key + 1`. */
  | {
      readonly _tag: "Sent"
      readonly key: number
      readonly text: string
      readonly photos: readonly ShownPhoto[]
      readonly at: number
      readonly seed: number
    }
  /**
   * The server is answering the message at `key`, or the one that goes there, as after a reload or on
   * another device. Its reply starts empty and takes `key + 1`.
   */
  | {
      readonly _tag: "Attached"
      readonly key: number
      readonly text: string
      readonly photos: readonly ChatPhotoId[]
      readonly at: number
      readonly seed: number
    }
  /** The message at `key` got no answer at all, so it may be sent again. Takes its empty reply away. */
  | { readonly _tag: "NotSent"; readonly key: number; readonly problem: SendProblem }
  /** A message that was not sent is taken out, to be sent afresh. */
  | { readonly _tag: "Dropped"; readonly key: number }
  /** Takes out a message with these words and photos that was not sent: it is being sent again. */
  | { readonly _tag: "DroppedUnsent"; readonly text: string; readonly photos: readonly ShownPhoto[] }
  | { readonly _tag: "Event"; readonly key: number; readonly event: AgentEvent; readonly at: number }
  /** The stream ended without `Done` or `Failed`: the connection dropped, or the Member stopped it. */
  | { readonly _tag: "Cut"; readonly key: number; readonly how: "connectionLost" | "stopped" }
  /** The thread as the server has it, read to learn how tapped changes went. */
  | { readonly _tag: "ProposalsRead"; readonly messages: readonly ChatHistoryMessage[] }
  | {
      readonly _tag: "UndoChanged"
      readonly key: number
      readonly checkpointId: AgentCheckpointId
      readonly undo: UndoState
    }
  | {
      readonly _tag: "CardSaved"
      readonly key: number
      readonly cardId: ChatCardId
      readonly recipeId: RecipeId
      readonly checkpointId: Option.Option<AgentCheckpointId>
    }
  /** What a photo's card showed was written from it. */
  | {
      readonly _tag: "CardApplied"
      readonly key: number
      readonly cardId: ChatCardId
      readonly applied: PantryPhotoApplied
    }
  /** What a chef's week wrote when the Member took it over. */
  | {
      readonly _tag: "WeekApplied"
      readonly key: number
      readonly cardId: ChatCardId
      readonly applied: WeekDraftApplied
    }
  | {
      readonly _tag: "ProposalEvent"
      readonly key: number
      readonly index: number
      readonly event: ProposalSignal
    }

const lacksPhoto = ({ card }: ChatCard): boolean =>
  (card._tag === "Suggestion" || card._tag === "Recipe") && Option.isNone(card.photo)

/** The cards still without a photo, which may get one later. */
export const cardsWithoutPhoto = (conversation: Conversation): readonly ChatCardId[] =>
  conversation.flatMap((entry) =>
    entry._tag === "Agent" ? entry.turn.cards.filter(lacksPhoto).map((card) => card.id) : []
  )

/**
 * A card shown again under its id replaces itself. A suggestion saved meanwhile stays saved: the
 * agent's later copy, such as the one bringing its photo, knows nothing of the save.
 */
const replaced = (old: ChatCard, next: ChatCard): ChatCard =>
  old.card._tag === "Suggestion" && next.card._tag === "Suggestion" && Option.isNone(next.card.savedAs)
    ? { id: next.id, card: { ...next.card, savedAs: old.card.savedAs } }
    : next

/** The list with `next` in the place of the item of its id, or added at its end. */
const shownUnderId = <Item extends { readonly id: ChatCardId }>(
  items: readonly Item[],
  next: Item,
  merged: (old: Item, next: Item) => Item = (_, latest) => latest
): readonly Item[] =>
  items.some((item) => item.id === next.id)
    ? items.map((item) => (item.id === next.id ? merged(item, next) : item))
    : [...items, next]

const shown = (cards: readonly ChatCard[], next: ChatCard): readonly ChatCard[] => shownUnderId(cards, next, replaced)

/** Marks a suggestion's card saved, or not saved once its save was undone. */
const savedAs = (cards: readonly ChatCard[], cardId: ChatCardId, recipeId: Option.Option<RecipeId>) =>
  cards.map((shownCard) =>
    shownCard.id === cardId && shownCard.card._tag === "Suggestion"
      ? { ...shownCard, card: { ...shownCard.card, savedAs: recipeId } }
      : shownCard
  )

/** Tools that only read, so they leave nothing to list as changed. */
const readOnlyTool = /^(get_|list_|search_|find_|translate_|suggest_|propose_|silpo_get|silpo_search|silpo_compare)/u

/** How much a tool says of what happened to a card it showed: a photo says less than other writes. */
const weight = (tool: string): number => {
  if (readOnlyTool.test(tool)) return 0
  return tool === "set_recipe_photo" ? 1 : 2
}

const attributed = (turn: AgentTurn, cardId: ChatCardId): AgentTurn["shownBy"] => {
  const tool = turn.tools.findLast((run) => Option.isNone(run.outcome))?.tool
  const before = turn.shownBy[cardId]
  return tool === undefined || (before !== undefined && weight(before) > weight(tool))
    ? turn.shownBy
    : { ...turn.shownBy, [cardId]: tool }
}

/** A proposal nobody has tapped. */
const offered = (
  action: ProposedAction,
  cardId: Option.Option<ChatCardId>,
  cart: CartPreview | undefined,
  restored = false
): Proposal => ({
  action,
  cardId,
  cart: Option.fromUndefinedOr(cart),
  restored,
  status: "open",
  tapped: Option.none(),
  recorded: Option.none(),
  importJob: Option.none()
})

const onEvent = (turn: AgentTurn, event: AgentEvent): AgentTurn => {
  switch (event._tag) {
    case "TextDelta":
      return { ...turn, text: turn.text + event.text }
    case "ToolStarted":
      return {
        ...turn,
        tools: [...turn.tools, { callId: event.callId, tool: event.tool, outcome: Option.none(), changes: [] }]
      }
    case "ToolFinished":
      return {
        ...turn,
        tools: turn.tools.map((run) =>
          run.callId === event.callId
            ? { ...run, outcome: Option.some(event.outcome), changes: event.changes ?? [] }
            : run
        )
      }
    case "Progress":
      return { ...turn, progress: Option.some({ done: event.done, total: event.total }) }
    case "Writing":
      return { ...turn, writing: shownUnderId(turn.writing, { id: event.id, title: event.title }) }
    case "Card":
      return {
        ...turn,
        writing: turn.writing.filter((place) => place.id !== event.id),
        shownBy: attributed(turn, event.id),
        cards: shown(turn.cards, { id: event.id, card: event.card })
      }
    case "SuggestionSaved":
      return { ...turn, chefSaved: [...turn.chefSaved, event.cardId] }
    case "Proposal":
      return {
        ...turn,
        proposals: [...turn.proposals, offered(event.action, Option.fromUndefinedOr(event.cardId), event.cart)]
      }
    case "Checkpoint":
      return { ...turn, recorded: Option.some({ checkpointId: event.checkpointId, undo: readyToUndo }) }
    case "Done":
      return { ...turn, writing: [], status: { _tag: "Done" } }
    case "Failed":
      return { ...turn, writing: [], status: { _tag: "Failed", reason: event.reason } }
    case "Stopped":
      return { ...turn, writing: [], status: { _tag: "Stopped" } }
  }
}

/** The events that put something new in front of the Member. */
const visible: Readonly<Record<AgentEvent["_tag"], boolean>> = {
  TextDelta: true,
  Writing: true,
  Card: true,
  SuggestionSaved: true,
  Proposal: true,
  Checkpoint: true,
  ToolStarted: false,
  ToolFinished: false,
  Progress: false,
  Done: false,
  Failed: false,
  Stopped: false
}

const arrived = (turn: AgentTurn, event: AgentEvent, at: number): AgentTurn =>
  turn.status._tag === "Streaming" && visible[event._tag]
    ? { ...turn, status: { ...turn.status, arrivedAt: Option.some(at) } }
    : turn

const onProposal = (proposal: Proposal, event: ProposalSignal): Proposal => {
  if (event === "cut") return proposal.status === "applying" ? { ...proposal, status: "failed" } : proposal
  switch (event._tag) {
    case "Tapped":
      return { ...proposal, status: "applying", tapped: Option.some(event.description) }
    case "Checkpoint":
      return { ...proposal, recorded: Option.some({ checkpointId: event.checkpointId, undo: readyToUndo }) }
    case "Done":
      return { ...proposal, status: "applied" }
    case "Failed":
    case "Stopped":
      return { ...proposal, status: "failed" }
    case "Card":
      return event.card._tag === "ImportJob" ? { ...proposal, importJob: Option.some(event.card.jobId) } : proposal
    case "TextDelta":
    case "ToolStarted":
    case "ToolFinished":
    case "Progress":
    case "Writing":
    case "Proposal":
    case "SuggestionSaved":
      return proposal
  }
}

const withUndo = (recorded: Option.Option<Recorded>, checkpointId: AgentCheckpointId, undo: UndoState) =>
  Option.map(recorded, (value) => (value.checkpointId === checkpointId ? { ...value, undo } : value))

const updateTurn = (state: Conversation, key: number, change: (turn: AgentTurn) => AgentTurn): Conversation =>
  state.map((entry) => (entry._tag === "Agent" && entry.key === key ? { ...entry, turn: change(entry.turn) } : entry))

/** The fresh cards' photos on the cards that had none; everything else stays as it is on screen. */
const photographed = (state: Conversation, messages: readonly ChatMessage[]): Conversation => {
  const found = new Map(
    messages.flatMap((message) => message.cards.filter((card) => !lacksPhoto(card)).map((card) => [card.id, card]))
  )
  return state.map((entry) =>
    entry._tag === "Agent"
      ? {
          ...entry,
          turn: {
            ...entry.turn,
            cards: entry.turn.cards.map((old) => {
              const next = lacksPhoto(old) ? found.get(old.id) : undefined
              return next === undefined ? old : replaced(old, next)
            })
          }
        }
      : entry
  )
}

/** Marks a suggestion's card saved, or not, in whichever reply shows it. */
const markedEverywhere = (state: Conversation, cardId: ChatCardId, recipeId: Option.Option<RecipeId>): Conversation =>
  state.map((entry) =>
    entry._tag === "Agent"
      ? { ...entry, turn: { ...entry.turn, cards: savedAs(entry.turn.cards, cardId, recipeId) } }
      : entry
  )

/** The card's write, in place of an earlier one of the same card. */
const written = (writes: readonly CardWrite[], cardId: ChatCardId, checkpointId: AgentCheckpointId) => [
  ...writes.filter((write) => write.cardId !== cardId),
  { cardId, recorded: { checkpointId, undo: readyToUndo } }
]

const decodeSaveInput = Schema.decodeUnknownOption(Schema.Struct({ cardId: ChatCardId }))

/** The cards whose save by the chef this checkpoint of the reply's holds. */
const savedUnder = (turn: AgentTurn, checkpointId: AgentCheckpointId): readonly ChatCardId[] => [
  ...(Option.exists(turn.recorded, (recorded) => recorded.checkpointId === checkpointId) ? turn.chefSaved : []),
  ...turn.proposals.flatMap((proposal) =>
    proposal.action.tool === "save_suggestion" &&
    Option.exists(proposal.recorded, (recorded) => recorded.checkpointId === checkpointId)
      ? Option.toArray(Option.map(decodeSaveInput(proposal.action.input), ({ cardId }) => cardId))
      : []
  )
]

/** An Undo of a turn's or a tapped change's checkpoint takes back the saves the chef made in it. */
const unsaved = (state: Conversation, key: number, checkpointId: AgentCheckpointId): Conversation =>
  state
    .flatMap((entry) => (entry._tag === "Agent" && entry.key === key ? savedUnder(entry.turn, checkpointId) : []))
    .reduce((next, cardId) => markedEverywhere(next, cardId, Option.none()), state)

export const conversationReducer = (state: Conversation, action: ConversationAction): Conversation => {
  const next = reduced(state, action)
  if (action._tag === "UndoChanged") {
    return action.undo._tag === "Undone" ? unsaved(next, action.key, action.checkpointId) : next
  }
  if (action._tag !== "Event" && action._tag !== "ProposalEvent") return next
  return action.event !== "cut" && action.event._tag === "SuggestionSaved"
    ? markedEverywhere(next, action.event.cardId, Option.some(action.event.recipeId))
    : next
}

/** Whether two messages hold the same photos of a draft. */
const sameLocal = (first: readonly ShownPhoto[], second: readonly ShownPhoto[]): boolean => {
  const keys = (photos: readonly ShownPhoto[]) =>
    photos.map((photo) => (photo._tag === "Local" ? String(photo.key) : photo.id)).join(" ")
  return keys(first) === keys(second)
}

const recordedOf = (change: StandingChange): Recorded => ({
  checkpointId: change.checkpointId,
  undo: undoStateOfStanding(change.standing)
})

/** A proposal tapped before the thread was read back, with the Undo of the call it ran. */
const appliedBefore = (
  action: ProposedAction,
  cardId: ChatCardId,
  cart: CartPreview | undefined,
  change: StandingChange
): Proposal => ({
  ...offered(action, Option.some(cardId), cart, true),
  status: "applied",
  recorded: Option.some(recordedOf(change))
})

/**
 * A saved thread as a conversation, with the proposals that still wait for a tap and the Undo of
 * each change its replies kept: a turn's, a suggestion's save, and a tapped proposal's call.
 */
const loaded = (messages: readonly ChatHistoryMessage[]): Conversation => {
  const waiting = waitingProposals(messages)
  const changes = messages.flatMap((message) => message.changes)
  const checkpointsOf = (tag: StandingChange["of"]["_tag"]) =>
    new Set(changes.filter((change) => change.of._tag === tag).map((change) => change.checkpointId))
  const turns = checkpointsOf("Turn")
  const applied = checkpointsOf("Applied")
  // A save made inside a turn or a tapped call is undone with it, so it has no Undo of its own.
  const ownSave = (change: StandingChange) => !turns.has(change.checkpointId) && !applied.has(change.checkpointId)
  const savedBy = (checkpointId: AgentCheckpointId): readonly ChatCardId[] =>
    changes.flatMap((change) =>
      change.of._tag === "Save" && change.checkpointId === checkpointId ? [change.of.cardId] : []
    )
  return messages.map((message, key): Entry => {
    if (message.author === "member") {
      return {
        _tag: "Member",
        key,
        text: message.text,
        photos: message.photos.map((id) => ({ _tag: "Stored", id })),
        delivery: "sent"
      }
    }
    const turn = Option.fromUndefinedOr(message.changes.find((change) => change.of._tag === "Turn"))
    const proposals = message.cards.flatMap(({ card, id }): readonly Proposal[] => {
      if (card._tag !== "Proposal") return []
      if (message.applying.includes(id)) {
        return [{ ...offered(card.action, Option.some(id), card.cart, true), status: "applying" }]
      }
      const still = waiting.find((proposal) => proposal.message === key && proposal.cardId === id)
      if (still !== undefined) return [offered(still.action, Option.some(id), still.cart, true)]
      const call = message.changes.find((change) => change.of._tag === "Applied" && change.of.cardId === id)
      return call === undefined ? [] : [appliedBefore(card.action, id, card.cart, call)]
    })
    const photoCards = new Set(message.cards.flatMap(({ card, id }) => (card._tag === "PantryPhoto" ? [id] : [])))
    return {
      _tag: "Agent",
      key,
      turn: {
        ...emptyReply,
        text: message.text,
        cards: message.cards,
        proposals,
        cardWrites: message.changes.flatMap((change) =>
          (change.of._tag === "Save" && ownSave(change)) ||
          (change.of._tag === "Applied" && photoCards.has(change.of.cardId))
            ? [{ cardId: change.of.cardId, recorded: recordedOf(change) }]
            : []
        ),
        chefSaved: Option.match(turn, { onNone: () => [], onSome: (change) => savedBy(change.checkpointId) }),
        recorded: Option.map(turn, recordedOf),
        imported: message.holdsImported,
        status: { _tag: "Done" }
      }
    }
  })
}

/**
 * How a tapped change stands, as the thread's messages tell it. One the server never got waits for a
 * tap again, and says that it was not applied if it was tapped here.
 */
const settled = (proposal: Proposal, messages: readonly ChatHistoryMessage[]): Proposal => {
  if (proposal.status !== "applying" || Option.isNone(proposal.cardId)) return proposal
  const cardId = proposal.cardId.value
  const message = messages.find(({ cards }) => cards.some((card) => card.id === cardId))
  const card = message?.cards.find(({ id }) => id === cardId)?.card
  if (message === undefined || card?._tag !== "Proposal") return { ...proposal, status: "failed" }
  if (message.applying.includes(cardId)) return proposal
  if (card.state === "waiting") return { ...proposal, status: Option.isSome(proposal.tapped) ? "failed" : "open" }
  const call = message.changes.find((change) => change.of._tag === "Applied" && change.of.cardId === cardId)
  return {
    ...proposal,
    status: "applied",
    recorded: Option.orElse(Option.map(Option.fromUndefinedOr(call), recordedOf), () => proposal.recorded)
  }
}

/** The suggestions among these messages that are saved, by card. */
const savesIn = (messages: readonly ChatHistoryMessage[]) =>
  messages.flatMap(({ cards }) =>
    cards.flatMap(({ card, id }) =>
      card._tag === "Suggestion" && Option.isSome(card.savedAs) ? [{ cardId: id, recipeId: card.savedAs }] : []
    )
  )

const answering = (at: number, seed: number): AgentTurn => ({
  ...emptyReply,
  status: { _tag: "Streaming", sentAt: at, seed, arrivedAt: Option.none() }
})

const reduced = (state: Conversation, action: ConversationAction): Conversation => {
  switch (action._tag) {
    case "PhotosRead":
      return photographed(state, action.messages)
    case "Loaded":
      return loaded(action.messages)
    case "Sent":
      return [
        ...state,
        { _tag: "Member", key: action.key, text: action.text, photos: action.photos, delivery: "sent" },
        {
          _tag: "Agent",
          key: action.key + 1,
          turn: answering(action.at, action.seed)
        }
      ]
    case "Attached":
      return [
        ...state.filter((entry) => entry.key < action.key),
        {
          _tag: "Member",
          key: action.key,
          text: action.text,
          photos: action.photos.map((id) => ({ _tag: "Stored", id })),
          delivery: "sent"
        },
        { _tag: "Agent", key: action.key + 1, turn: answering(action.at, action.seed) }
      ]
    case "ProposalsRead":
      return savesIn(action.messages).reduce<Conversation>(
        (next, { cardId, recipeId }) => markedEverywhere(next, cardId, recipeId),
        state.map((entry) =>
          entry._tag === "Agent"
            ? {
                ...entry,
                turn: {
                  ...entry.turn,
                  proposals: entry.turn.proposals.map((proposal) => settled(proposal, action.messages))
                }
              }
            : entry
        )
      )
    case "NotSent":
      return state.flatMap((entry): Conversation => {
        if (entry.key === action.key + 1) return []
        return entry.key === action.key && entry._tag === "Member" ? [{ ...entry, delivery: action.problem }] : [entry]
      })
    case "DroppedUnsent":
      return state.filter(
        (entry) =>
          !(
            entry._tag === "Member" &&
            entry.delivery !== "sent" &&
            entry.text === action.text &&
            sameLocal(entry.photos, action.photos)
          )
      )
    case "Dropped":
      return state.filter((entry) => entry.key !== action.key)
    case "Event":
      return updateTurn(state, action.key, (turn) => arrived(onEvent(turn, action.event), action.event, action.at))
    case "Cut":
      return updateTurn(state, action.key, (turn) =>
        turn.status._tag !== "Streaming"
          ? turn
          : {
              ...turn,
              writing: [],
              status: action.how === "stopped" ? { _tag: "Stopped" } : { _tag: "Failed", reason: "connectionLost" }
            }
      )
    case "UndoChanged":
      return updateTurn(state, action.key, (turn) => ({
        ...turn,
        cards:
          action.undo._tag === "Undone"
            ? turn.cardWrites
                .filter((write) => write.recorded.checkpointId === action.checkpointId)
                .reduce((cards, write) => savedAs(cards, write.cardId, Option.none()), turn.cards)
            : turn.cards,
        cardWrites: turn.cardWrites.map((write) =>
          write.recorded.checkpointId === action.checkpointId
            ? { ...write, recorded: { ...write.recorded, undo: action.undo } }
            : write
        ),
        recorded: withUndo(turn.recorded, action.checkpointId, action.undo),
        proposals: turn.proposals.map((proposal) => ({
          ...proposal,
          recorded: withUndo(proposal.recorded, action.checkpointId, action.undo)
        }))
      }))
    case "CardSaved":
      return updateTurn(state, action.key, (turn) => ({
        ...turn,
        cards: savedAs(turn.cards, action.cardId, Option.some(action.recipeId)),
        cardWrites: Option.match(action.checkpointId, {
          onNone: () => turn.cardWrites.filter((write) => write.cardId !== action.cardId),
          onSome: (checkpointId) => written(turn.cardWrites, action.cardId, checkpointId)
        })
      }))
    case "CardApplied":
      return updateTurn(state, action.key, (turn) => ({
        ...turn,
        cards: turn.cards.map((old) =>
          old.id === action.cardId && old.card._tag === "PantryPhoto"
            ? { id: old.id, card: { ...old.card, applied: Option.some(action.applied) } }
            : old
        ),
        cardWrites: written(turn.cardWrites, action.cardId, action.applied.checkpointId)
      }))
    case "WeekApplied":
      return updateTurn(state, action.key, (turn) => ({
        ...turn,
        cards: turn.cards.map((old) =>
          old.id === action.cardId && old.card._tag === "WeekDraft"
            ? { id: old.id, card: { ...old.card, applied: Option.some(action.applied) } }
            : old
        ),
        cardWrites: written(turn.cardWrites, action.cardId, action.applied.checkpointId)
      }))
    case "ProposalEvent":
      return updateTurn(state, action.key, (turn) => ({
        ...turn,
        proposals: turn.proposals.map((proposal, index) =>
          index === action.index ? onProposal(proposal, action.event) : proposal
        )
      }))
  }
}

export const isStreaming = (state: Conversation): boolean =>
  state.some((entry) => entry._tag === "Agent" && entry.turn.status._tag === "Streaming")

/** What happened to a card, for the list of changes: none when it was only read. */
export const cardChange = (turn: AgentTurn, cardId: ChatCardId): "none" | "photo" | "other" => {
  const tool = turn.shownBy[cardId]
  if (tool === undefined) return "other"
  if (readOnlyTool.test(tool)) return "none"
  return tool === "set_recipe_photo" ? "photo" : "other"
}

/** The tools that changed something, show no card of their own and name no dish. */
export const changedWithoutCard = (turn: AgentTurn): readonly string[] => {
  const carded =
    /^(create_recipe|update_recipe$|set_recipe_photo|restore_recipe|update_kitchen_notes|update_pantry|silpo_sync_cart|import_)/u
  return turn.tools
    .filter((run) => Option.contains(run.outcome, "succeeded") && run.changes.length === 0)
    .map((run) => run.tool)
    .filter((tool) => !readOnlyTool.test(tool) && !carded.test(tool))
}

/** The conversation's newest card of what a photo showed, which stands in front of the older ones. */
export const latestPhotoCard = (state: Conversation): Option.Option<ChatCardId> =>
  Option.fromUndefinedOr(
    state
      .flatMap((entry) => (entry._tag === "Agent" ? entry.turn.cards : []))
      .findLast(({ card }) => card._tag === "PantryPhoto")?.id
  )

/** The chat's latest week from the chef, the only one that can still fill the plan. */
export const latestWeekDraft = (state: Conversation): Option.Option<ChatCardId> =>
  Option.fromUndefinedOr(
    state
      .flatMap((entry) => (entry._tag === "Agent" ? entry.turn.cards : []))
      .findLast(({ card }) => card._tag === "WeekDraft")?.id
  )
