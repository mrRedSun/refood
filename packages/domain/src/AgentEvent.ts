import { Schema } from "effect"
import { CartDiff } from "./Cart.ts"
import { AgentCheckpointId, ImportJobId, KitchenNoteId, RecipeId } from "./Ids.ts"

// What one agent turn tells the client, shared by the agent, apps/api (over SSE), apps/bot and
// apps/web.

/** Something a tool did that the chat shows as a card. */
export const ToolCard = Schema.TaggedUnion({
  Recipe: { recipeId: RecipeId, title: Schema.String },
  CartChange: { diff: CartDiff },
  KitchenNote: { noteId: KitchenNoteId, text: Schema.String },
  ImportJob: { jobId: ImportJobId }
})
export type ToolCard = typeof ToolCard.Type

/**
 * A change the agent wanted to make in a marked turn (docs/ARCHITECTURE.md, "Untrusted content in
 * turns"). It has not happened. The Member applies it with a button, which runs it as a new call
 * outside the marked turn, with its own AgentCheckpoint.
 */
export const ProposedAction = Schema.Struct({
  tool: Schema.NonEmptyString,
  input: Schema.Json
})
export type ProposedAction = typeof ProposedAction.Type

/** Why a turn ended without finishing. A client shows each one as a fixed message. */
export const AgentFailure = Schema.Literals([
  "threadNotFound",
  "modelUnavailable",
  "quotaExhausted",
  // The model's answer was cut off, blocked or empty. Whatever text arrived before stays.
  "replyIncomplete",
  "storageUnavailable",
  "stepLimit",
  "tokenLimit",
  "timedOut",
  "actionFailed"
])
export type AgentFailure = typeof AgentFailure.Type

/**
 * One element of a turn's output. `Done` and `Failed` are terminal, and every stream ends with
 * exactly one of them. `Checkpoint` names the turn's AgentCheckpoint, for Undo; it comes before the
 * terminal element of a turn that changed something, also when that turn failed.
 */
export const AgentEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  ToolStarted: { callId: Schema.String, tool: Schema.String },
  ToolFinished: {
    callId: Schema.String,
    tool: Schema.String,
    outcome: Schema.Literals(["succeeded", "failed", "refused"])
  },
  Card: { card: ToolCard },
  Proposal: { action: ProposedAction },
  Checkpoint: { checkpointId: AgentCheckpointId },
  Done: {},
  Failed: { reason: AgentFailure }
})
export type AgentEvent = typeof AgentEvent.Type
