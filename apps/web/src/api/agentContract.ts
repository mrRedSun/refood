// The chat endpoints `RefoodApi` does not hold yet. Move them into the contract with the api's chat
// handlers.
import { ChatMessage, ChatThread, ChatThreadId, HouseholdRequired, Locale, SessionAuth } from "@refood/domain"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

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
