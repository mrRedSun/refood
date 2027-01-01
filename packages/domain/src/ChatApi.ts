import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { AgentEvent, ProposedAction, ModelFailure } from "./AgentEvent.ts"
import { HouseholdRequired, RecipeView, SessionAuth } from "./Api.ts"
import { AgentCheckpointId, ChatCardId, ChatThreadId, RecipeId, RecipeRevisionId } from "./Ids.ts"
import { Locale } from "./Locale.ts"
import { ChatMessage, ChatThreadNotFound } from "./Ports.ts"
import { Servings } from "./Recipe.ts"
import { ChatThread } from "./Records.ts"

/** What a chat turn is asked with: the Member's own words and their active language. */
export const TurnPayload = Schema.Struct({
  message: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  locale: Locale
})
export type TurnPayload = typeof TurnPayload.Type

/** One mid-cook Ask Chef question, scoped to the Recipe revision and step on screen. */
export const ChefQuestionPayload = Schema.Struct({
  recipeId: RecipeId,
  revisionId: RecipeRevisionId,
  step: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  servings: Servings,
  locale: Locale,
  question: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2_000))
})
export type ChefQuestionPayload = typeof ChefQuestionPayload.Type

/** Why an Ask Chef answer did not arrive. */
export const ChefFailure = Schema.Literals(["unavailable", "notFound", "quotaExhausted", ...ModelFailure.literals])
export type ChefFailure = typeof ChefFailure.Type

/** One element of an Ask Chef answer. `Done` and `Failed` are terminal, and a stream ends with one of them. */
export const ChefEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  Done: {},
  Failed: { reason: ChefFailure }
})
export type ChefEvent = typeof ChefEvent.Type

const threadParams = { id: ChatThreadId }

/** How often a stream with nothing to say writes an SSE comment, so a proxy keeps it open. */
export const sseKeepAlive = "15 seconds"

/**
 * Chat threads, the agent's turns and Ask Chef. `turn`, `apply` and `chef` answer with server-sent
 * events, one JSON element per `data:` field, and closing the response stops the work. What goes
 * wrong once a stream has started, a thread that is not the caller's included, is its `Failed`
 * element.
 */
/** No suggestion the caller can see has this card id. */
export class SuggestionNotFound extends Schema.TaggedError<SuggestionNotFound>()(
  "SuggestionNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The Recipe a suggestion was saved as. `checkpointId` is what Undo of that save names. */
export const SavedSuggestion = Schema.Struct({
  recipe: RecipeView,
  checkpointId: Schema.OptionFromNullOr(AgentCheckpointId)
})
export type SavedSuggestion = typeof SavedSuggestion.Type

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
    }),
    HttpApiEndpoint.post("turn", "/threads/:id/turns", {
      params: threadParams,
      payload: TurnPayload,
      success: HttpApiSchema.StreamSse({ data: AgentEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    }),
    // Applies a change the agent proposed, when the Member taps it.
    HttpApiEndpoint.post("apply", "/actions", {
      payload: ProposedAction,
      success: HttpApiSchema.StreamSse({ data: AgentEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    }),
    // Saves a suggested Recipe exactly as its card showed it. Tapped again, it answers with the
    // same Recipe; after its Undo, it saves a new one.
    HttpApiEndpoint.post("saveSuggestion", "/cards/:cardId/save", {
      params: { cardId: ChatCardId },
      success: SavedSuggestion,
      error: [HouseholdRequired, SuggestionNotFound]
    }),
    HttpApiEndpoint.post("chef", "/chef", {
      payload: ChefQuestionPayload,
      success: HttpApiSchema.StreamSse({ data: ChefEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/chat") {}
