import type {
  AgentEvent,
  ChatCardId,
  ChatGroup,
  ChatHistoryMessage,
  ChatMessageId,
  ChatPhotoId,
  ChatThread,
  ChatThreadId,
  ChatThreadNotFound,
  FollowEvent,
  HouseholdRequired,
  Locale,
  PantryFull,
  PantryPhotoApplied,
  PantryPhotoApplyRequest,
  WeekDraftApplied,
  WeekDraftApplyRequest,
  WeekDraftNotFound,
  WeekDraftStale,
  WeekDraftSuperseded,
  PantryPhotoNotFound,
  PantryPhotoStale,
  PantryPhotoSuperseded,
  ProposedAction,
  SavedSuggestion,
  SignInRequired,
  SuggestionNotFound
} from "@refood/domain"
import { Data, Effect, Option, Stream } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, requestFailures, transportFailures, type ApiUnavailable } from "./errors.ts"
import { streamed } from "./streamed.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable
export type TurnStream = Stream.Stream<AgentEvent, Common>

/** The api would not keep this photo. */
export class ChatPhotoRefused extends Data.TaggedError("ChatPhotoRefused")<{
  readonly reason: "unsupported" | "tooLarge" | "tooManyUnsent"
}> {}

/** A photo crosses a slow phone line, so it gets longer than other calls. */
const uploadTimeout = "60 seconds"

const refused = (reason: ChatPhotoRefused["reason"]) => () => Effect.fail(new ChatPhotoRefused({ reason }))

/** Chat threads and the agent's turns. */
export interface ChatApiShape {
  readonly threads: Effect.Effect<readonly ChatThread[], Common>
  readonly createThread: Effect.Effect<ChatThread, Common>
  readonly messages: (id: ChatThreadId) => Effect.Effect<readonly ChatHistoryMessage[], Common | ChatThreadNotFound>
  readonly shareThread: (id: ChatThreadId, shared: boolean) => Effect.Effect<ChatThread, Common | ChatThreadNotFound>
  /** Deletes one of the Member's chats, with its photos. */
  readonly removeThread: (id: ChatThreadId) => Effect.Effect<void, Common | ChatThreadNotFound>
  /** Keeps a photo for a message still to be sent, and answers the id that names it. */
  readonly uploadPhoto: (bytes: Uint8Array) => Effect.Effect<ChatPhotoId, Common | ChatPhotoRefused>
  /**
   * Sends a message and follows its answer. Interrupting the stream only ends the following. Sent
   * again under the same id, a message is never doubled: its running answer is followed from the start.
   */
  readonly turn: (
    id: ChatThreadId,
    message: string,
    photos: readonly ChatPhotoId[],
    locale: Locale,
    messageId: ChatMessageId
  ) => TurnStream
  /** The answer being written in a thread, from its first event. */
  readonly follow: (id: ChatThreadId) => Stream.Stream<FollowEvent, Common | ChatThreadNotFound>
  /** Stops the answer to one message of the Member's. One that is over stays as it is. */
  readonly stopTurn: (id: ChatThreadId, messageId: ChatMessageId) => Effect.Effect<void, Common | ChatThreadNotFound>
  /** Applies a change the agent proposed. Only ever called from a Member's own tap. */
  readonly apply: (action: ProposedAction, cardId: Option.Option<ChatCardId>) => TurnStream
  /** Saves a suggested Recipe as its card showed it, once however often it is asked. */
  readonly saveSuggestion: (cardId: ChatCardId) => Effect.Effect<SavedSuggestion, Common | SuggestionNotFound>
  /** Writes what is ticked on a photo's card, once however often it is asked. */
  readonly applyPantryPhoto: (
    cardId: ChatCardId,
    request: PantryPhotoApplyRequest
  ) => Effect.Effect<
    PantryPhotoApplied,
    Common | PantryPhotoNotFound | PantryPhotoSuperseded | PantryPhotoStale | PantryFull
  >
  /** Saves a chef's week and fills the plan with it, once however often it is asked. */
  readonly applyWeekDraft: (
    cardId: ChatCardId,
    request: WeekDraftApplyRequest
  ) => Effect.Effect<WeekDraftApplied, Common | WeekDraftNotFound | WeekDraftSuperseded | WeekDraftStale>
}

/** `ChatApiShape` over the derived `RefoodApi` client. */
export const chatApi = (client: HttpApiClient.Client<typeof ChatGroup>): ChatApiShape => ({
  threads: client.chat.threads().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  createThread: client.chat.createThread().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  messages: (id) =>
    client.chat.messages({ params: { id } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  shareThread: (id, shared) =>
    client.chat
      .share({ params: { id }, payload: { shared } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  removeThread: (id) =>
    client.chat
      .removeThread({ params: { id } })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  uploadPhoto: (bytes) =>
    client.chat.uploadPhoto({ payload: Stream.make(bytes) }).pipe(
      Effect.map((uploaded) => uploaded.id),
      Effect.timeout(uploadTimeout),
      Effect.catchTags({
        ...transportFailures,
        ImageUnsupported: refused("unsupported"),
        ImageTooLarge: refused("tooLarge"),
        TooManyUnsentPhotos: refused("tooManyUnsent")
      })
    ),
  turn: (id, message, photos, locale, messageId) =>
    streamed(
      client.chat
        .turn({ params: { id }, payload: { messageId, message, locale, ...(photos.length === 0 ? {} : { photos }) } })
        .pipe(Effect.catchTags(requestFailures))
    ),
  follow: (id) => streamed(client.chat.follow({ params: { id } }).pipe(Effect.catchTags(requestFailures))),
  stopTurn: (id, messageId) =>
    client.chat
      .stop({ params: { id }, payload: { messageId } })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  applyPantryPhoto: (cardId, request) =>
    client.chat
      .applyPantryPhoto({ params: { cardId }, payload: request })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  applyWeekDraft: (cardId, request) =>
    client.chat
      .applyWeekDraft({ params: { cardId }, payload: request })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  saveSuggestion: (cardId) =>
    client.chat
      .saveSuggestion({ params: { cardId } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  apply: (action, cardId) => {
    const payload = Option.match(cardId, { onNone: () => action, onSome: (id) => ({ ...action, cardId: id }) })
    return streamed(client.chat.apply({ payload }).pipe(Effect.catchTags(requestFailures)))
  }
})
