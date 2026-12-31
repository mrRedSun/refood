import type {
  AgentEvent,
  ChatCardId,
  ChatGroup,
  ChatMessage,
  ChatThread,
  ChatThreadId,
  ChatThreadNotFound,
  HouseholdRequired,
  Locale,
  ProposedAction,
  SavedSuggestion,
  SignInRequired,
  SuggestionNotFound
} from "@refood/domain"
import { Effect, type Stream } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, requestFailures, transportFailures, type ApiUnavailable } from "./errors.ts"
import { streamed } from "./streamed.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable
export type TurnStream = Stream.Stream<AgentEvent, Common>

/** Chat threads and the agent's turns. */
export interface ChatApiShape {
  readonly threads: Effect.Effect<readonly ChatThread[], Common>
  readonly createThread: Effect.Effect<ChatThread, Common>
  readonly messages: (id: ChatThreadId) => Effect.Effect<readonly ChatMessage[], Common | ChatThreadNotFound>
  readonly shareThread: (id: ChatThreadId, shared: boolean) => Effect.Effect<ChatThread, Common | ChatThreadNotFound>
  /** One turn. Interrupting the stream closes the request, which stops the turn. */
  readonly turn: (id: ChatThreadId, message: string, locale: Locale) => TurnStream
  /** Applies a change the agent proposed. Only ever called from a Member's own tap. */
  readonly apply: (action: ProposedAction) => TurnStream
  /** Saves a suggested Recipe as its card showed it, once however often it is asked. */
  readonly saveSuggestion: (cardId: ChatCardId) => Effect.Effect<SavedSuggestion, Common | SuggestionNotFound>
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
  turn: (id, message, locale) =>
    streamed(
      client.chat.turn({ params: { id }, payload: { message, locale } }).pipe(Effect.catchTags(requestFailures))
    ),
  saveSuggestion: (cardId) =>
    client.chat
      .saveSuggestion({ params: { cardId } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  apply: (action) => streamed(client.chat.apply({ payload: action }).pipe(Effect.catchTags(requestFailures)))
})
