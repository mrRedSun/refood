import { userAgent } from "@refood/domain"
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat"
import {
  Config,
  ConfigProvider,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  type Redacted,
  Schedule,
  Schema,
  Stream
} from "effect"
import { type AiError, LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"

// The model behind the agent, the translator and the importer (docs/ARCHITECTURE.md,
// "packages/agent"): an OpenAI-compatible chat completions endpoint as a swappable `LanguageModel`
// layer. The default is `kimi-k3.2-flash` on OpenCode Go. A second, pay-as-you-go endpoint can be
// configured, and takes over when the first answers that its allowance is spent.

/** One OpenAI-compatible chat completions endpoint and the model to ask there. */
export interface ModelEndpoint {
  /** The base URL that `/chat/completions` is appended to. */
  readonly baseUrl: string
  readonly apiKey: Redacted.Redacted
  readonly model: string
  /** Sent as `reasoning_effort` when set, and otherwise left to the endpoint's default. */
  readonly reasoningEffort: Option.Option<ReasoningEffort>
}

/** How hard a reasoning model thinks before it answers, as chat completions endpoints name it. */
export const ReasoningEffort = Schema.Literals(["none", "minimal", "low", "medium", "high", "xhigh", "max"])
export type ReasoningEffort = typeof ReasoningEffort.Type

export interface ModelProviderSettingsShape {
  readonly primary: ModelEndpoint
  /** Asked when the primary endpoint's allowance or rate limit is spent. */
  readonly fallback: Option.Option<ModelEndpoint>
  /** The app's own `User-Agent`, which OpenCode Go asks clients to send instead of a library's. */
  readonly userAgent: string
  /** The longest one attempt may take, response body included. */
  readonly requestTimeout: Duration.Duration
  /** The largest response body read, in bytes. A larger one fails the request. */
  readonly maxResponseBytes: number
  /** How many times a transient failure (network, 408, 429, 5xx) is retried. */
  readonly retries: number
}

/** The app's `User-Agent` toward model providers. */
export { userAgent }

/** OpenCode Go's OpenAI-compatible API. */
export const openCodeGoBaseUrl = "https://opencode.ai/inference/go/v1"

/** The default model: fast, cheap, and good enough in Ukrainian. It reads pictures and video. */
export const defaultModel = "kimi-k3.2-flash"

const HttpsUrl = Schema.URL.check(Schema.makeFilter((url: URL) => url.protocol === "https:" || "must use https"))

/**
 * What the primary endpoint is asked when `MODEL_REASONING_EFFORT` is not set. At the default model's
 * own effort it thinks for over a minute before the first Recipe (docs/ARCHITECTURE.md, "packages/agent").
 */
export const defaultReasoningEffort: ReasoningEffort = "low"

/** `default` sends no effort, for an endpoint that does not take the field. */
const effortConfig = Config.option(
  Config.schema(Schema.Literals([...ReasoningEffort.literals, "default"]), "MODEL_REASONING_EFFORT")
).pipe(
  Config.map((given) =>
    Option.match(given, {
      // An endpoint nobody said anything about may not take the field, so the fallback is sent none.
      onNone: () => ({ primary: Option.some(defaultReasoningEffort), fallback: Option.none<ReasoningEffort>() }),
      onSome: (value) => {
        const effort = value === "default" ? Option.none<ReasoningEffort>() : Option.some(value)
        return { primary: effort, fallback: effort }
      }
    })
  )
)

/** The endpoint read from `<prefix>BASE_URL`, `<prefix>API_KEY` and `<prefix>MODEL`. */
const endpointConfig = (prefix: string, defaults: { readonly baseUrl?: string; readonly model?: string }) =>
  Config.all({
    baseUrl: Config.schema(HttpsUrl, `${prefix}BASE_URL`).pipe(
      defaults.baseUrl === undefined ? (config) => config : Config.withDefault(new URL(defaults.baseUrl))
    ),
    apiKey: Config.Redacted(`${prefix}API_KEY`),
    model: Config.NonEmptyString(`${prefix}MODEL`).pipe(
      defaults.model === undefined ? (config) => config : Config.withDefault(defaults.model)
    )
  }).pipe(
    Config.map((values): Omit<ModelEndpoint, "reasoningEffort"> => ({
      baseUrl: values.baseUrl.href.replace(/\/$/u, ""),
      apiKey: values.apiKey,
      model: values.model
    }))
  )

/**
 * The fallback is set by all three of its variables or by none, so a half-written fallback fails
 * at start instead of being ignored.
 */
const fallbackConfig = Config.all({
  baseUrl: Config.option(Config.String("MODEL_FALLBACK_BASE_URL")),
  apiKey: Config.option(Config.String("MODEL_FALLBACK_API_KEY")),
  model: Config.option(Config.String("MODEL_FALLBACK_MODEL"))
}).pipe(
  Config.flatMap((values) => {
    const given = [values.baseUrl, values.apiKey, values.model].filter(Option.isSome).length
    if (given === 0) {
      return Config.succeed(Option.none<Omit<ModelEndpoint, "reasoningEffort">>())
    }
    if (given < 3) {
      return Config.fail(
        new ConfigProvider.SourceError({
          message:
            "MODEL_FALLBACK_BASE_URL, MODEL_FALLBACK_API_KEY and MODEL_FALLBACK_MODEL are set together or not at all"
        })
      )
    }
    return Config.map(endpointConfig("MODEL_FALLBACK_", {}), Option.some)
  })
)

/** Where and how the model is called, read from the environment once at start. */
export class ModelProviderSettings extends Context.Service<ModelProviderSettings, ModelProviderSettingsShape>()(
  "@refood/agent/ModelProviderSettings"
) {
  static readonly config: Config.Config<ModelProviderSettingsShape> = Config.all({
    primary: endpointConfig("MODEL_", { baseUrl: openCodeGoBaseUrl, model: defaultModel }),
    fallback: fallbackConfig,
    effort: effortConfig,
    requestTimeout: Config.Duration("MODEL_REQUEST_TIMEOUT").pipe(Config.withDefault(Duration.seconds(90))),
    maxResponseBytes: Config.Int("MODEL_MAX_RESPONSE_BYTES").pipe(
      // A streamed answer costs some 300 bytes a token, so the longest one allowed needs about 5 MB.
      Config.withDefault(16_000_000)
    ),
    retries: Config.Int("MODEL_RETRIES").pipe(Config.withDefault(2))
  }).pipe(
    Config.map(({ effort, fallback, primary, ...values }) => ({
      ...values,
      primary: { ...primary, reasoningEffort: effort.primary },
      fallback: Option.map(fallback, (endpoint) => ({ ...endpoint, reasoningEffort: effort.fallback })),
      userAgent
    }))
  )

  static readonly layer = Layer.effect(ModelProviderSettings, ModelProviderSettings.config)
}

/**
 * The `x-opencode-session` sent with the model requests made inside it. OpenCode Go routes and
 * caches prompts by it, so a chat thread keeps one for its whole life, stored with the thread, and
 * a translation or an import takes a fresh random one per job. Requests outside any session get a
 * random id each.
 */
export const ModelSession = Context.Reference<Option.Option<string>>("@refood/agent/ModelSession", {
  defaultValue: () => Option.none()
})

/** Runs `effect` with its model requests in session `id`. */
export const withModelSession =
  (id: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, ModelSession, Option.some(id))

/** Set on a second attempt: ask the fallback model at once, when there is one. */
export const PreferFallback = Context.Reference<boolean>("@refood/agent/PreferFallback", {
  defaultValue: () => false
})

/** Told when a response goes past the size limit, since the client's error no longer says so. */
export const ResponseOverflow = Context.Reference<() => void>("@refood/agent/ResponseOverflow", {
  defaultValue: () => () => undefined
})

/** A response body that went past the limit, reported as a failed decode. */
const tooLarge = (response: HttpClientResponse.HttpClientResponse, limit: number) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.DecodeError({
      request: response.request,
      response,
      description: `The response body is larger than ${limit.toString()} bytes`
    })
  })

/** A web `Response` with the same status and headers, and the body given. */
const rebuild = (response: HttpClientResponse.HttpClientResponse, body: ReadableStream<Uint8Array> | Blob) =>
  HttpClientResponse.fromWeb(
    response.request,
    new Response(response.status === 204 || response.status === 304 ? null : body, {
      status: response.status,
      headers: Object.entries(response.headers)
    })
  )

/**
 * Bounds what a response may return. A JSON body is read whole here, so the client's timeout
 * covers reading it; an event stream is passed on as it arrives and fails once it goes past the
 * limit.
 */
const limitResponseBody =
  (limit: number) =>
  <E, R>(
    client: HttpClient.HttpClient.With<E, R>
  ): HttpClient.HttpClient.With<E | HttpClientError.HttpClientError, R> =>
    HttpClient.transformResponse(client, (effect) =>
      Effect.flatMap(Effect.all([effect, ResponseOverflow]), ([response, overflowed]) => {
        const declared = Number(response.headers["content-length"] ?? "0")
        if (declared > limit) {
          overflowed()
          return Effect.fail(tooLarge(response, limit))
        }
        let seen = 0
        const bounded = Stream.mapEffect(response.stream, (chunk: Uint8Array) => {
          seen += chunk.byteLength
          if (seen > limit) {
            overflowed()
            return Effect.fail(tooLarge(response, limit))
          }
          return Effect.succeed(chunk)
        })
        if ((response.headers["content-type"] ?? "").startsWith("text/event-stream")) {
          return Effect.succeed(rebuild(response, Stream.toReadableStream(bounded)))
        }
        return Stream.runCollect(bounded).pipe(
          Effect.map((chunks) => rebuild(response, new Blob(chunks.map((chunk) => new Uint8Array(chunk)))))
        )
      })
    )

/**
 * The HTTP client toward one endpoint: the app's `User-Agent`, the session header, a bounded
 * response, a timeout per attempt, and retries for transient failures only, never waiting longer
 * than 20 seconds for a `Retry-After`. Chat completions without tools are idempotent, so retrying
 * them is safe.
 */
export const providerHttpClient = (
  settings: ModelProviderSettingsShape,
  sessionId: Effect.Effect<string>
): ((client: HttpClient.HttpClient) => HttpClient.HttpClient) => {
  return (client) =>
    client.pipe(
      HttpClient.mapRequestEffect((request) =>
        Effect.map(sessionId, (id) =>
          request.pipe(
            HttpClientRequest.setHeader("user-agent", settings.userAgent),
            HttpClientRequest.setHeader("x-opencode-session", id)
          )
        )
      ),
      limitResponseBody(settings.maxResponseBytes),
      HttpClient.timeout(settings.requestTimeout),
      HttpClient.retryTransient({
        schedule: Schedule.exponential("500 millis").pipe(Schedule.while(HttpClient.retryAfterAtMost("20 seconds"))),
        times: settings.retries
      })
    )
}

/** Whether the primary endpoint said that its allowance or its rate limit is spent. */
export const fallsBack = (error: AiError.AiError): boolean =>
  error.reason._tag === "QuotaExhaustedError" || error.reason._tag === "RateLimitError"

/**
 * One client over two endpoints: every chat request goes to the primary, and goes again to the
 * fallback, with the fallback's model, when the primary's allowance or rate limit is spent, after
 * the primary's own retries. Under `PreferFallback` it goes to the fallback alone. The fallback is
 * asked with its own model and reasoning effort.
 */
const withFallback = (
  primary: OpenAiClient.Service,
  fallback: OpenAiClient.Service,
  endpoint: ModelEndpoint
): OpenAiClient.Service => {
  // A field left undefined is not sent.
  const own = { model: endpoint.model, reasoning_effort: Option.getOrUndefined(endpoint.reasoningEffort) }
  const retry =
    <A>(again: Effect.Effect<A, AiError.AiError>) =>
    (error: AiError.AiError) =>
      fallsBack(error) ? again : Effect.fail(error)
  const either = <A>(
    first: Effect.Effect<A, AiError.AiError>,
    other: Effect.Effect<A, AiError.AiError>
  ): Effect.Effect<A, AiError.AiError> =>
    Effect.flatMap(PreferFallback, (preferred) =>
      preferred ? other : first.pipe(Effect.catchTag("AiError", retry(other)))
    )
  return {
    client: primary.client,
    createResponse: (request) =>
      either(primary.createResponse(request), fallback.createResponse({ ...request, ...own })),
    createResponseStream: (request) =>
      either(primary.createResponseStream(request), fallback.createResponseStream({ ...request, ...own })),
    // Embedding models differ between providers, so embeddings never fall back.
    createEmbedding: primary.createEmbedding
  }
}

/**
 * The `LanguageModel` over the configured endpoints. It needs an `HttpClient`, which the app
 * supplies (`FetchHttpClient` in production, a fake one in tests), and the settings.
 */
export const ModelProviderLive: Layer.Layer<
  LanguageModel.LanguageModel,
  never,
  ModelProviderSettings | HttpClient.HttpClient | SecureRandom.SecureRandom
> = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* ModelProviderSettings
    const random = yield* SecureRandom.SecureRandom
    const sessionId = Effect.flatMap(ModelSession, (session) =>
      Option.match(session, { onNone: () => random.uuidV4(), onSome: Effect.succeed })
    )
    const transformClient = providerHttpClient(settings, sessionId)
    const clientFor = (endpoint: ModelEndpoint) =>
      OpenAiClient.make({ apiUrl: endpoint.baseUrl, apiKey: endpoint.apiKey, transformClient })
    const primary = yield* clientFor(settings.primary)
    const client = yield* Option.match(settings.fallback, {
      onNone: () => Effect.succeed(primary),
      onSome: (fallback) => Effect.map(clientFor(fallback), (other) => withFallback(primary, other, fallback))
    })
    // Chat completions takes it as a top-level `reasoning_effort`, which the client passes through.
    const config = Option.match(settings.primary.reasoningEffort, {
      onNone: () => ({}),
      onSome: (effort) => ({ reasoning_effort: effort })
    })
    return OpenAiLanguageModel.layer({ model: settings.primary.model, config }).pipe(
      Layer.provide(Layer.succeed(OpenAiClient.OpenAiClient, client))
    )
  })
)
