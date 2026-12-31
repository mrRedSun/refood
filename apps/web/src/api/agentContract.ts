// A mirror of `AgentEvent.ts` in packages/domain as pull request #55 declares it, plus the chat
// endpoints no backend branch serves yet. Delete the mirrored schemas when #55 merges, and move the
// endpoints into `RefoodApi` with the api's chat handlers.
import {
  AgentCheckpointId,
  CartDiff,
  ChatThread,
  ChatThreadId,
  ImportJobId,
  KitchenNoteId,
  Locale,
  RecipeId,
  SessionAuth,
  HouseholdRequired
} from "@refood/domain"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export const ToolCard = Schema.TaggedUnion({
  Recipe: { recipeId: RecipeId, title: Schema.String },
  CartChange: { diff: CartDiff },
  KitchenNote: { noteId: KitchenNoteId, text: Schema.String },
  ImportJob: { jobId: ImportJobId }
})
export type ToolCard = typeof ToolCard.Type

/** A change the agent wanted to make in a marked turn. It has not happened until the Member taps. */
export const ProposedAction = Schema.Struct({ tool: Schema.NonEmptyString, input: Schema.Json })
export type ProposedAction = typeof ProposedAction.Type

export const AgentFailure = Schema.Literals([
  "threadNotFound",
  "modelUnavailable",
  "quotaExhausted",
  "storageUnavailable",
  "stepLimit",
  "tokenLimit",
  "timedOut",
  "actionFailed"
])
export type AgentFailure = typeof AgentFailure.Type

export const ToolOutcome = Schema.Literals(["succeeded", "failed", "refused"])
export type ToolOutcome = typeof ToolOutcome.Type

export const AgentEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  ToolStarted: { callId: Schema.String, tool: Schema.String },
  ToolFinished: { callId: Schema.String, tool: Schema.String, outcome: ToolOutcome },
  Card: { card: ToolCard },
  Proposal: { action: ProposedAction },
  Checkpoint: { checkpointId: AgentCheckpointId },
  Done: {},
  Failed: { reason: AgentFailure }
})
export type AgentEvent = typeof AgentEvent.Type

export const ChatMessage = Schema.Struct({
  author: Schema.Literals(["member", "agent"]),
  text: Schema.String,
  at: Schema.DateTimeUtcFromString,
  holdsImported: Schema.Boolean
})
export type ChatMessage = typeof ChatMessage.Type

export class ChatThreadNotFound extends Schema.TaggedError<ChatThreadNotFound>()(
  "ChatThreadNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** What a turn is asked with: the Member's own words and their language. */
export const TurnPayload = Schema.Struct({ message: Schema.String, locale: Locale })

const threadParams = { id: ChatThreadId }

/**
 * Chat threads. A turn (`POST /api/chat/threads/:id/turns`, `TurnPayload`) and a tapped proposal
 * (`POST /api/chat/actions`, `ProposedAction`) answer with server-sent `AgentEvent`s, which
 * `WebApi` reads as a stream, so they are not endpoints of this group.
 */
export class ChatGroup extends HttpApiGroup.make("chat")
  .add(
    HttpApiEndpoint.get("threads", "/threads", { success: Schema.Array(ChatThread), error: HouseholdRequired }),
    HttpApiEndpoint.post("createThread", "/threads", { success: ChatThread, error: HouseholdRequired }),
    HttpApiEndpoint.get("messages", "/threads/:id/messages", {
      params: threadParams,
      success: Schema.Array(ChatMessage),
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    HttpApiEndpoint.put("share", "/threads/:id/sharing", {
      params: threadParams,
      payload: Schema.Struct({ shared: Schema.Boolean }),
      success: ChatThread,
      error: [HouseholdRequired, ChatThreadNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/chat") {}
