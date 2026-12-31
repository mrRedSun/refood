import { Duration, Effect, Layer, Option, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpClient, HttpClientResponse } from "effect/http"
import { ModelProviderLive, ModelProviderSettings, type ModelProviderSettingsShape } from "../../src/index.ts"

/** What the fake provider saw of one request. */
export interface SeenRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Record<string, unknown>
}

/** One scripted answer: a status and a JSON body, or a request that never gets an answer. */
export type Answer =
  | { readonly status: number; readonly json: unknown; readonly headers?: Readonly<Record<string, string>> }
  | { readonly status: number; readonly text: string; readonly headers?: Readonly<Record<string, string>> }
  | "hang"

export const testSettings: ModelProviderSettingsShape = {
  primary: {
    baseUrl: "https://go.example.test/v1",
    apiKey: Redacted.make("primary-key"),
    model: "deepseek-v4.1-flash"
  },
  fallback: Option.none(),
  reasoningEffort: Option.none(),
  userAgent: "refood/0.0.0",
  requestTimeout: Duration.seconds(30),
  maxResponseBytes: 10_000,
  retries: 2
}

/** A chat completion whose assistant message is `content`. */
export const completion = (content: string) => ({
  status: 200,
  json: {
    id: "chatcmpl-test",
    model: "deepseek-v4.1-flash",
    created: 1_767_225_600,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
  }
})

const decoder = new TextDecoder()

const parseBody = (body: unknown): Record<string, unknown> => {
  if (body instanceof Uint8Array) {
    const parsed: unknown = JSON.parse(decoder.decode(body))
    if (typeof parsed === "object" && parsed !== null) {
      return Object.fromEntries(Object.entries(parsed))
    }
  }
  return {}
}

/**
 * An `HttpClient` that answers from a script, one answer per request in order (the last one
 * repeats), and records every request it saw.
 */
export const scriptedHttpClient = (answers: readonly Answer[]) => {
  const seen: SeenRequest[] = []
  const client = HttpClient.make((request, url) => {
    seen.push({
      url: url.href,
      headers: { ...request.headers },
      body: parseBody(request.body._tag === "Uint8Array" ? request.body.body : undefined)
    })
    const answer = answers[Math.min(seen.length, answers.length) - 1] ?? "hang"
    if (answer === "hang") {
      return Effect.never
    }
    const body = "json" in answer ? JSON.stringify(answer.json) : answer.text
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(body, {
          status: answer.status,
          headers: { "content-type": "application/json", ...answer.headers }
        })
      )
    )
  })
  return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

/** The provider's `LanguageModel` over a scripted client. */
export const providerOver = (
  http: Layer.Layer<HttpClient.HttpClient>,
  settings: ModelProviderSettingsShape = testSettings
) =>
  ModelProviderLive.pipe(
    Layer.provide(Layer.mergeAll(http, Layer.succeed(ModelProviderSettings, settings), SecureRandom.layerWebCrypto))
  )
