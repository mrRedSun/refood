import {
  AgentEvent,
  SignInRequired,
  type ChatMessage,
  type ChatThread,
  type ChatThreadId,
  type HouseholdRequired,
  type Locale,
  type ProposedAction
} from "@refood/domain"
import { Effect, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { HttpApiClient } from "effect/http-api"
import type { ChatGroup, ChatThreadNotFound } from "./agentContract.ts"
import { ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable
export type TurnStream = Stream.Stream<AgentEvent, SignInRequired | ApiUnavailable>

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
}

/** The longest a turn's stream may stay silent before it counts as lost. */
const silenceLimit = "3 minutes"

/** A POST that answers with server-sent events, each one a JSON `AgentEvent`. */
const events = (http: HttpClient.HttpClient, url: string, body: unknown): TurnStream => {
  const lost = () => Stream.fail(new ApiUnavailable({ cause: "stream" }))
  return Stream.unwrap(
    http
      .execute(
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.accept("text/event-stream"),
          HttpClientRequest.bodyJsonUnsafe(body)
        )
      )
      .pipe(
        Effect.timeout("30 seconds"),
        Effect.catch((cause) => Effect.fail(new ApiUnavailable({ cause }))),
        Effect.flatMap((response): Effect.Effect<TurnStream, SignInRequired | ApiUnavailable> => {
          if (response.status === 401) return Effect.fail(new SignInRequired())
          if (response.status !== 200) return Effect.fail(new ApiUnavailable({ cause: response.status }))
          return Effect.succeed(
            response.stream.pipe(
              Stream.decodeText(),
              Stream.pipeThroughChannel(Sse.decodeDataSchema(AgentEvent)),
              Stream.map((event) => event.data),
              Stream.timeoutOrElse({ duration: silenceLimit, orElse: lost }),
              Stream.catch(lost)
            )
          )
        })
      )
  )
}

/** `ChatApiShape` over the derived client, and the same HTTP client for the streamed calls. */
export const chatApi = (
  client: HttpApiClient.Client<typeof ChatGroup>,
  http: HttpClient.HttpClient,
  baseUrl: string
): ChatApiShape => ({
  threads: client.chat.threads().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  createThread: client.chat.createThread().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  messages: (id) =>
    client.chat.messages({ params: { id } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  shareThread: (id, shared) =>
    client.chat
      .share({ params: { id }, payload: { shared } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  turn: (id, message, locale) =>
    events(http, new URL(`/api/chat/threads/${id}/turns`, baseUrl).href, { message, locale }),
  apply: (action) => events(http, new URL("/api/chat/actions", baseUrl).href, action)
})
