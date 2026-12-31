import type { AgentCheckpointId, AgentEvent, ChatViewer, Locale, ProposedAction, RecipeContent } from "@refood/domain"
import { Context, Data, type Effect, type Stream } from "effect"

// What the bot's Telegram side needs from the rest of refood. Adapters.ts joins these to the same
// agent, tools and stores the api uses.

/** Who is acting: the linked Member and their Household, never anything a message says. */
export type Actor = ChatViewer

export class AssistantUnavailable extends Data.TaggedError("AssistantUnavailable") {}

export class ChatAgent extends Context.Service<
  ChatAgent,
  {
    /** One turn of the Member's thread for this conversation, on the agent the web app talks to. */
    readonly run: (turn: {
      readonly actor: Actor
      readonly conversation: string
      readonly message: string
      readonly locale: Locale
    }) => Stream.Stream<AgentEvent>
    readonly apply: (actor: Actor, action: ProposedAction) => Stream.Stream<AgentEvent>
    /** Leaves the conversation's thread behind, so the next message starts a new one. */
    readonly reset: (actor: Actor, conversation: string) => Effect.Effect<void, AssistantUnavailable>
  }
>()("@refood/bot/ChatAgent") {}

/**
 * Culinary questions in a group. It takes the question and nothing else, so no Household data can
 * reach a group reply: there is no way to hand it any.
 */
export class CulinaryAssistant extends Context.Service<
  CulinaryAssistant,
  { readonly answer: (question: string, locale: Locale) => Effect.Effect<string, AssistantUnavailable> }
>()("@refood/bot/CulinaryAssistant") {}

export type UndoOutcome = "undone" | "alreadyUndone" | "changedSince" | "windowPassed" | "notFound" | "cartNotRestored"

/** The Household writes the bot makes itself: saving an import, and undoing a checkpoint. */
export class HouseholdWrites extends Context.Service<
  HouseholdWrites,
  {
    /** Saves an imported Recipe under its own checkpoint, which the Undo button names. */
    readonly saveRecipe: (actor: Actor, content: RecipeContent) => Effect.Effect<AgentCheckpointId>
    readonly revert: (actor: Actor, checkpointId: AgentCheckpointId) => Effect.Effect<UndoOutcome>
  }
>()("@refood/bot/HouseholdWrites") {}
