import {
  AgentCheckpointId,
  CartDiff,
  type HouseholdId,
  type Locale,
  type MemberId,
  type RecipeContent
} from "@refood/domain"
import { Context, Data, type Effect, Schema, type Stream } from "effect"

// What the bot needs from the rest of refood. `ChatAgent` mirrors packages/agent's `AgentRuntime`
// (issue #19), which is not on a branch yet: wiring it in is one adapter in Live.ts.

/** Who is acting: the linked Member and their Household, never anything a message says. */
export interface Actor {
  readonly memberId: MemberId
  readonly householdId: HouseholdId
}

export const AgentFailure = Schema.Literals([
  "threadNotFound",
  "modelUnavailable",
  "quotaExhausted",
  "toolsUnavailable",
  "storageUnavailable",
  "stepLimit",
  "tokenLimit",
  "timedOut",
  "actionFailed"
])
export type AgentFailure = typeof AgentFailure.Type

export const AgentCard = Schema.TaggedUnion({
  Recipe: { title: Schema.String },
  CartChange: { diff: CartDiff },
  KitchenNote: { text: Schema.String },
  ImportJob: {}
})
export type AgentCard = typeof AgentCard.Type

/** A change the agent proposes in a marked turn, which only the Member's tap applies. */
export const Proposal = Schema.Struct({ tool: Schema.NonEmptyString, input: Schema.Json })
export type Proposal = typeof Proposal.Type

export const AgentEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  Card: { card: AgentCard },
  Proposal: { action: Proposal },
  Checkpoint: { checkpointId: AgentCheckpointId },
  Done: {},
  Failed: { reason: AgentFailure }
})
export type AgentEvent = typeof AgentEvent.Type

export class ChatAgent extends Context.Service<
  ChatAgent,
  {
    /** One turn of the Member's thread for this chat, the same agent the web app talks to. */
    readonly run: (turn: {
      readonly actor: Actor
      readonly conversation: string
      readonly message: string
      readonly locale: Locale
    }) => Stream.Stream<AgentEvent>
    readonly apply: (actor: Actor, action: Proposal) => Stream.Stream<AgentEvent>
    readonly reset: (actor: Actor, conversation: string) => Effect.Effect<void>
  }
>()("@refood/bot/ChatAgent") {}

export class AssistantUnavailable extends Data.TaggedError("AssistantUnavailable") {}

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
