import { Effect, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { AgentEvent, PantryPhotoApplied, ProposedAction, ModelFailure, TurnRefusal } from "./AgentEvent.ts"
import { PantryFull } from "./Pantry.ts"
import { PantryPhotoApplyRequest, PantryPhotoNotFound, PantryPhotoStale, PantryPhotoSuperseded } from "./PantryPhoto.ts"
import {
  WeekDraftApplied,
  WeekDraftApplyRequest,
  WeekDraftNotFound,
  WeekDraftStale,
  WeekDraftSuperseded
} from "./WeekDraft.ts"
import {
  HouseholdRequired,
  ImageTooLarge,
  ImageUnsupported,
  MediaNotFound,
  RecipeView,
  SessionAuth,
  WebpBytes
} from "./Api.ts"
import { SilpoProductId } from "./Cart.ts"
import {
  AgentCheckpointId,
  ChatCardId,
  ChatMessageId,
  ChatPhotoId,
  ChatThreadId,
  MealPrepId,
  MealPrepRevisionId,
  RecipeId,
  RecipeRevisionId
} from "./Ids.ts"
import { Locale } from "./Locale.ts"
import { UndoStanding } from "./Checkpoint.ts"
import { ChatMessage, ChatThreadNotFound, MessageChange } from "./Ports.ts"
import { Servings } from "./Recipe.ts"
import { ChatThread } from "./Records.ts"

/** The most photos one message holds. */
export const maxPhotosPerMessage = 4

/** The photos of one message: at most `maxPhotosPerMessage`, each once. */
export const MessagePhotos = Schema.Array(ChatPhotoId).check(Schema.isMaxLength(maxPhotosPerMessage), Schema.isUnique())

/**
 * What a chat turn is asked with: the Member's own words, the photos uploaded for this message, and
 * their active language. Words or a photo, at least one of them.
 */
export const TurnPayload = Schema.Struct({
  /**
   * The name the client gives the message. Sent again under it, as after a lost connection, the
   * message joins its own turn and never starts a second one. A client without one cannot do that.
   */
  messageId: Schema.optionalKey(ChatMessageId),
  message: Schema.Trim.check(Schema.isMaxLength(20_000)),
  photos: Schema.optionalKey(MessagePhotos),
  locale: Locale
}).check(
  Schema.makeFilter(
    ({ message, photos }) => message !== "" || (photos?.length ?? 0) > 0 || "a message needs words or a photo"
  )
)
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

/** The same about one step of a MealPrep, as the cook sees it. */
export const PrepQuestionPayload = Schema.Struct({
  mealPrepId: MealPrepId,
  revisionId: MealPrepRevisionId,
  step: ChefQuestionPayload.fields.step,
  locale: Locale,
  question: ChefQuestionPayload.fields.question
})
export type PrepQuestionPayload = typeof PrepQuestionPayload.Type

/** Why an Ask Chef answer did not arrive. */
export const ChefFailure = Schema.Literals([
  "unavailable",
  "notFound",
  "quotaExhausted",
  ...ModelFailure.literals,
  ...TurnRefusal.literals
])
export type ChefFailure = typeof ChefFailure.Type

/** One element of an Ask Chef answer. `Done` and `Failed` are terminal, and a stream ends with one of them. */
export const ChefEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  Done: {},
  Failed: { reason: ChefFailure }
})
export type ChefEvent = typeof ChefEvent.Type

/**
 * What following a thread gives. First whether an answer is being written: `Idle` is then all there
 * is, and the stored messages are complete. `Running` names the message being answered, which may
 * not be stored yet, and each `Said` is one event of its turn, from the first. A stream that ends
 * without a terminal event was cut, or its reader may no longer read the thread.
 */
export const FollowEvent = Schema.TaggedUnion({
  Idle: {},
  Running: { messageId: ChatMessageId, message: Schema.String, photos: Schema.Array(ChatPhotoId) },
  Said: { event: AgentEvent }
})
export type FollowEvent = typeof FollowEvent.Type

const threadParams = { id: ChatThreadId }

/** How often a stream with nothing to say writes an SSE comment, so a proxy keeps it open. */
export const sseKeepAlive = "15 seconds"

/** The Member has too many photos uploaded and not sent yet. */
export class TooManyUnsentPhotos extends Schema.TaggedError<TooManyUnsentPhotos>()(
  "TooManyUnsentPhotos",
  {},
  { httpApiStatus: 429 }
) {}

export const UploadedChatPhoto = Schema.Struct({ id: ChatPhotoId })
export type UploadedChatPhoto = typeof UploadedChatPhoto.Type

/** No suggestion the caller can see has this card id. */
export class SuggestionNotFound extends Schema.TaggedError<SuggestionNotFound>()(
  "SuggestionNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** A change a message holds, with whether its Undo would go through now. */
export const StandingChange = Schema.Struct({ ...MessageChange.fields, standing: UndoStanding })
export type StandingChange = typeof StandingChange.Type

/** A message as a thread's history gives it: its changes say where their Undo stands. */
export const ChatHistoryMessage = Schema.Struct({
  ...ChatMessage.fields,
  changes: Schema.Array(StandingChange).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([]))
  ),
  /** Its proposals that were tapped and are being applied now. They read as applied already. */
  applying: Schema.Array(ChatCardId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([]))
  )
})
export type ChatHistoryMessage = typeof ChatHistoryMessage.Type

/** The Recipe a suggestion was saved as. `checkpointId` is what Undo of that save names. */
export const SavedSuggestion = Schema.Struct({
  recipe: RecipeView,
  checkpointId: Schema.OptionFromNullOr(AgentCheckpointId)
})
export type SavedSuggestion = typeof SavedSuggestion.Type

/**
 * Chat threads, the agent's turns and Ask Chef. `turn`, `follow`, `apply` and `chef` answer with
 * server-sent events, one JSON element per `data:` field. A turn and an applied change belong to the
 * server: closing the response only ends the following, and `stop` stops a turn. An Ask Chef answer
 * is not stored, so closing its response does stop it. What goes wrong once a stream has started, a
 * thread that is not the caller's included, is its `Failed` element.
 */
export class ChatGroup extends HttpApiGroup.make("chat")
  .add(
    HttpApiEndpoint.get("threads", "/threads", { success: Schema.Array(ChatThread), error: HouseholdRequired }),
    HttpApiEndpoint.post("createThread", "/threads", { success: ChatThread, error: HouseholdRequired }),
    HttpApiEndpoint.get("messages", "/threads/:id/messages", {
      params: threadParams,
      success: Schema.Array(ChatHistoryMessage),
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    HttpApiEndpoint.put("share", "/threads/:id/sharing", {
      params: threadParams,
      payload: Schema.Struct({ shared: Schema.Boolean }),
      success: ChatThread,
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    // Deletes the chat, its photos with it. Only its owner can.
    HttpApiEndpoint.delete("removeThread", "/threads/:id", {
      params: threadParams,
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    // Keeps one photo for a message still to be sent; a turn then names it. Never sent, it goes after a day.
    HttpApiEndpoint.post("uploadPhoto", "/photos", {
      payload: HttpApiSchema.StreamUint8Array({ contentType: "application/octet-stream" }),
      success: UploadedChatPhoto.pipe(HttpApiSchema.status(201)),
      error: [HouseholdRequired, ImageTooLarge, ImageUnsupported, TooManyUnsentPhotos]
    }),
    HttpApiEndpoint.post("turn", "/threads/:id/turns", {
      params: threadParams,
      payload: TurnPayload,
      success: HttpApiSchema.StreamSse({ data: AgentEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    }),
    // The answer being written in a thread the caller may read, from its first event.
    HttpApiEndpoint.get("follow", "/threads/:id/turn", {
      params: threadParams,
      success: HttpApiSchema.StreamSse({ data: FollowEvent, keepAlive: sseKeepAlive }),
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    // Stops the answer to one message, and answers once what was said is kept. Only the thread's
    // owner can. An answer that is over stays as it is.
    HttpApiEndpoint.post("stop", "/threads/:id/turn/stop", {
      params: threadParams,
      payload: Schema.Struct({ messageId: ChatMessageId }),
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, ChatThreadNotFound]
    }),
    // Applies a change the agent proposed, when the Member taps it.
    HttpApiEndpoint.post("apply", "/actions", {
      payload: Schema.Struct({ ...ProposedAction.fields, cardId: Schema.optionalKey(ChatCardId) }),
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
    // Writes what the Member ticked on a photo's card into the Pantry, as one AgentCheckpoint. Tapped
    // again, it writes nothing and answers with what was written; after its Undo, it writes anew.
    HttpApiEndpoint.post("applyPantryPhoto", "/cards/:cardId/pantry", {
      params: { cardId: ChatCardId },
      payload: PantryPhotoApplyRequest,
      success: PantryPhotoApplied,
      error: [HouseholdRequired, PantryPhotoNotFound, PantryPhotoSuperseded, PantryPhotoStale, PantryFull]
    }),
    // Saves the suggestions of a chef's week and fills the plan with it, as one AgentCheckpoint.
    // Tapped again, it writes nothing and answers with what was written; after its Undo, it writes anew.
    HttpApiEndpoint.post("applyWeekDraft", "/cards/:cardId/week", {
      params: { cardId: ChatCardId },
      payload: WeekDraftApplyRequest,
      success: WeekDraftApplied,
      error: [HouseholdRequired, WeekDraftNotFound, WeekDraftSuperseded, WeekDraftStale]
    }),
    // The photo of a product of a proposed cart change, as refood's own copy: the app's
    // Content-Security-Policy lets a browser load nothing from Silpo.
    HttpApiEndpoint.get("proposalPhoto", "/cards/:cardId/products/:productId/photo", {
      params: { cardId: ChatCardId, productId: SilpoProductId },
      success: WebpBytes,
      error: [HouseholdRequired, MediaNotFound]
    }),
    HttpApiEndpoint.post("chef", "/chef", {
      payload: ChefQuestionPayload,
      success: HttpApiSchema.StreamSse({ data: ChefEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.post("chefMealPrep", "/chef/meal-prep", {
      payload: PrepQuestionPayload,
      success: HttpApiSchema.StreamSse({ data: ChefEvent, keepAlive: sseKeepAlive }),
      error: HouseholdRequired
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/chat") {}
