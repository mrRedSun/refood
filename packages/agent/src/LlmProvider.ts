import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Random,
  type Redacted,
  Result,
  Schedule,
  Schema,
  Stream
} from "effect"
import { AiError, LanguageModel, type Response } from "effect/ai"
import { Sse } from "effect/encoding"
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import {
  Chunk,
  Completion,
  completionParts,
  endStream,
  initialStreamState,
  invalidResponse,
  isFailoverable,
  isTransient,
  refusal,
  requestBody,
  stepStream,
  wireError
} from "./OpenAiWire.ts"

/** OpenCode Go's OpenAI-compatible API. */
export const openCodeGoBaseUrl = "https://opencode.ai/inference/go/openai/v1"
export const defaultModel = "glm-5.3-flash"
export const userAgent = "refood-agent/1.0"

export interface Endpoint {
  readonly baseUrl: string
  readonly apiKey: Redacted.Redacted
  readonly model: string
}

export interface ProviderSettings {
  readonly primary: Endpoint
  /**
   * Any OpenAI-compatible endpoint, asked when the primary has used up its quota or keeps failing.
   * OpenCode Go has 5-hour and weekly caps, so production sets one.
   */
  readonly fallback: Option.Option<Endpoint>
  /** How long an endpoint has to start a streamed answer, retries included. */
  readonly responseTimeout: Duration.Duration
  /** The same for a whole answer, which starts only once it is written. */
  readonly completionTimeout: Duration.Duration
  /** How long a stream may stay silent. */
  readonly idleTimeout: Duration.Duration
  readonly retries: number
  readonly maxOutputTokens: number
}

export const defaultProviderLimits = {
  responseTimeout: Duration.seconds(45),
  completionTimeout: Duration.minutes(2),
  idleTimeout: Duration.seconds(45),
  retries: 2,
  maxOutputTokens: 4096
} as const

/** The most of one answer that is read, in UTF-16 units of the stream. */
const maxStreamLength = 8_000_000

/**
 * The `x-opencode-session` of the chat thread being answered, which OpenCode Go uses for routing
 * and prompt caching. Calls that belong to no thread share one session per layer.
 */
export const ProviderSession = Context.Reference<string | undefined>("@refood/agent/ProviderSession", {
  defaultValue: () => undefined
})

/** The session value of a chat thread, whose id is a random UUID stored with it. */
export const sessionOfThread = (threadId: string): string => `ses_${threadId}`

const timedOut = () => wireError(new AiError.InternalProviderError({ description: "The provider did not answer" }))

/** No URL and no headers: neither a key nor an endpoint may reach a log. */
const lost = () => wireError(new AiError.NetworkError({ reason: "TransportError", method: "POST", url: "" }))

const make = (settings: ProviderSettings) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const ownSession = `ses_refood_${String(yield* Random.nextIntBetween(1, Number.MAX_SAFE_INTEGER))}`

    const send = (endpoint: Endpoint, body: Readonly<Record<string, unknown>>, deadline: Duration.Duration) =>
      Effect.gen(function* () {
        const session = yield* ProviderSession
        const request = HttpClientRequest.post(`${endpoint.baseUrl}/chat/completions`).pipe(
          HttpClientRequest.bearerToken(endpoint.apiKey),
          HttpClientRequest.setHeaders({ "user-agent": userAgent, "x-opencode-session": session ?? ownSession }),
          HttpClientRequest.bodyJsonUnsafe({ ...body, model: endpoint.model })
        )
        const response = yield* http.execute(request).pipe(Effect.mapError(lost))
        return response
      }).pipe(
        Effect.flatMap((response) =>
          response.status >= 200 && response.status < 300
            ? Effect.succeed(response)
            : response.text.pipe(
                Effect.orElseSucceed(() => ""),
                Effect.flatMap((text) => Effect.fail(refusal(response.status, text)))
              )
        ),
        Effect.retry({
          while: isTransient,
          times: settings.retries,
          schedule: Schedule.exponential("500 millis")
        }),
        // Outside the retry, so that a silent endpoint leaves the turn time to ask the fallback.
        Effect.timeoutOrElse({ duration: deadline, orElse: () => Effect.fail(timedOut()) })
      )

    const withFallback = <A, R>(
      use: (endpoint: Endpoint) => Effect.Effect<A, AiError.AiError, R>
    ): Effect.Effect<A, AiError.AiError, R> =>
      Option.match(settings.fallback, {
        onNone: () => use(settings.primary),
        onSome: (fallback) => use(settings.primary).pipe(Effect.catchIf(isFailoverable, () => use(fallback)))
      })

    const readCompletion = (response: HttpClientResponse.HttpClientResponse) =>
      response.json.pipe(
        Effect.mapError(lost),
        Effect.timeoutOrElse({ duration: settings.idleTimeout, orElse: () => Effect.fail(timedOut()) }),
        Effect.flatMap((json) =>
          Schema.decodeUnknownEffect(Completion)(json).pipe(
            Effect.mapError(() => invalidResponse("The answer is not a chat completion"))
          )
        )
      )

    const streamParts = (
      response: HttpClientResponse.HttpClientResponse
    ): Stream.Stream<Response.StreamPartEncoded, AiError.AiError> =>
      Stream.suspend(() => {
        let state = initialStreamState
        let length = 0
        const chunks = response.stream.pipe(
          Stream.mapError(lost),
          Stream.timeoutOrElse({ duration: settings.idleTimeout, orElse: () => Stream.fail(timedOut()) }),
          Stream.decodeText(),
          Stream.mapEffect((text) => {
            length += text.length
            return length > maxStreamLength
              ? Effect.fail(invalidResponse("The answer is too long"))
              : Effect.succeed(text)
          }),
          Stream.pipeThroughChannel(Sse.decode<AiError.AiError, unknown>({ maxEventSize: maxStreamLength })),
          Stream.catchTags({
            Retry: () => Stream.fail(invalidResponse("The stream asked for a reconnect")),
            SseError: () => Stream.fail(invalidResponse("The stream is not valid server-sent events"))
          }),
          Stream.takeUntil((event) => event.data === "[DONE]"),
          Stream.filter((event) => event.data !== "[DONE]"),
          Stream.mapEffect((event) =>
            Schema.decodeUnknownEffect(Schema.fromJsonString(Chunk))(event.data).pipe(
              Effect.mapError(() => invalidResponse("A stream event is not a chat completion chunk")),
              Effect.flatMap((chunk) => {
                if (chunk.error !== undefined && chunk.error !== null) {
                  return Effect.fail(refusal(500, chunk.error.message ?? ""))
                }
                const [next, parts] = stepStream(state, chunk)
                state = next
                return Effect.succeed(parts)
              })
            )
          ),
          Stream.flatMap((parts) => Stream.fromIterable(parts))
        )
        const end = Stream.suspend(() =>
          Result.match(endStream(state), {
            onFailure: (error) => Stream.fail(error),
            onSuccess: (parts) => Stream.fromIterable(parts)
          })
        )
        return Stream.concat(chunks, end)
      })

    /** Asks the fallback when the primary fails before it has given any part of an answer. */
    const streamWithFallback = (
      body: Readonly<Record<string, unknown>>
    ): Stream.Stream<Response.StreamPartEncoded, AiError.AiError> => {
      const attempt = (endpoint: Endpoint) =>
        Stream.unwrap(
          Effect.map(
            send(
              endpoint,
              { ...body, stream: true, stream_options: { include_usage: true } },
              settings.responseTimeout
            ),
            streamParts
          )
        )
      return Option.match(settings.fallback, {
        onNone: () => attempt(settings.primary),
        onSome: (fallback) =>
          Stream.suspend(() => {
            let answered = false
            return attempt(settings.primary).pipe(
              Stream.tap(() =>
                Effect.sync(() => {
                  answered = true
                })
              ),
              Stream.catchIf(
                (error) => !answered && isFailoverable(error),
                () => attempt(fallback)
              )
            )
          })
      })
    }

    const bodyOf = (options: LanguageModel.ProviderOptions) =>
      Effect.fromResult(requestBody(options, { maxTokens: settings.maxOutputTokens }))

    return yield* LanguageModel.make({
      generateText: (options) =>
        Effect.flatMap(bodyOf(options), (body) =>
          withFallback((endpoint) => Effect.flatMap(send(endpoint, body, settings.completionTimeout), readCompletion))
        ).pipe(Effect.map(completionParts)),
      streamText: (options) => Stream.unwrap(Effect.map(bodyOf(options), streamWithFallback))
    })
  })

const endpointFrom = (prefix: string, defaults: { readonly baseUrl?: string; readonly model?: string }) => {
  const text = (name: string, fallback: string | undefined) => {
    const config = Config.NonEmptyString(`${prefix}_${name}`)
    return fallback === undefined ? config : config.pipe(Config.withDefault(fallback))
  }
  return Config.all({
    baseUrl: text("BASE_URL", defaults.baseUrl),
    apiKey: Config.Redacted(`${prefix}_API_KEY`),
    model: text("MODEL", defaults.model)
  })
}

/** Reads the endpoints from the environment (`.env.example`). */
export const providerSettingsFromEnv = Effect.gen(function* () {
  const primary = yield* endpointFrom("REFOOD_LLM", { baseUrl: openCodeGoBaseUrl, model: defaultModel })
  // The base URL switches the fallback on. A key or model missing after that is a startup error,
  // not a silently missing fallback.
  const fallbackUrl = yield* Config.option(Config.NonEmptyString("REFOOD_LLM_FALLBACK_BASE_URL"))
  const fallback = Option.isSome(fallbackUrl)
    ? Option.some(yield* endpointFrom("REFOOD_LLM_FALLBACK", { baseUrl: fallbackUrl.value }))
    : Option.none<Endpoint>()
  return { ...defaultProviderLimits, primary, fallback } satisfies ProviderSettings
})

/** The `LanguageModel` that the agent, the importer and the translator use. */
export const layer = (settings: ProviderSettings) => Layer.effect(LanguageModel.LanguageModel, make(settings))

export const layerFromEnv = Layer.effect(LanguageModel.LanguageModel, Effect.flatMap(providerSettingsFromEnv, make))
