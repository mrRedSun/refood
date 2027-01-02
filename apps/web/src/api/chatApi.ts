import type {
  AgentEvent,
  ChatCardId,
  ChatGroup,
  ChatHistoryMessage,
  ChatPhotoId,
  ChatThread,
  ChatThreadId,
  ChatThreadNotFound,
  HouseholdRequired,
  Locale,
  PantryFull,
  PantryPhotoApplied,
  PantryPhotoApplyRequest,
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
  /** One turn. Interrupting the stream closes the request, which stops the turn. */
  readonly turn: (id: ChatThreadId, message: string, photos: readonly ChatPhotoId[], locale: Locale) => TurnStream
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
  turn: (id, message, photos, locale) =>
    streamed(
      client.chat
        .turn({ params: { id }, payload: { message, locale, ...(photos.length === 0 ? {} : { photos }) } })
        .pipe(Effect.catchTags(requestFailures))
    ),
  applyPantryPhoto: (cardId, request) =>
    client.chat
      .applyPantryPhoto({ params: { cardId }, payload: request })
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
