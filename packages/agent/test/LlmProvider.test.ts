import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Fiber, Layer, Option, Redacted, Schema, Stream } from "effect"
import { LanguageModel, Tool, Toolkit } from "effect/ai"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import {
  defaultProviderLimits,
  layer,
  ProviderSession,
  providerSettingsFromEnv,
  type ProviderSettings,
  sessionOfThread
} from "../src/index.ts"

const endpoint = (name: string) => ({
  baseUrl: `https://${name}.example/v1`,
  apiKey: Redacted.make(`${name}-key`),
  model: `${name}-model`
})

const settings: ProviderSettings = {
  ...defaultProviderLimits,
  primary: endpoint("go"),
  fallback: Option.some(endpoint("spare"))
}

interface Sent {
  readonly url: string
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: unknown
}

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))

/** An HTTP client that answers each request from its host and the request's number. */
const fakeHttp = (answer: (url: string, n: number) => Response | "silent") => {
  const sent: Sent[] = []
  const client = HttpClient.make((request, url) => {
    const body = request.body._tag === "Uint8Array" ? decodeBody(new TextDecoder().decode(request.body.body)) : null
    sent.push({ url: url.href, headers: request.headers, body })
    const response = answer(url.href, sent.length)
    return response === "silent" ? Effect.never : Effect.succeed(HttpClientResponse.fromWeb(request, response))
  })
  return { sent, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

const sse = (...events: readonly unknown[]) =>
  new Response(
    events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } }
  )

const delta = (value: object, finish: string | null = null) => ({ choices: [{ delta: value, finish_reason: finish }] })

const answer = (text: string) => sse(delta({ content: text }, "stop"), "[DONE]")

const tool = Tool.dynamic("rename_recipe", { description: "Rename", parameters: { type: "object" } })
const toolkit: Toolkit.WithHandler<Record<string, typeof tool>> = {
  tools: { rename_recipe: tool },
  handle: () => Effect.die(new Error("unused"))
}

const ask = Effect.flatMap(LanguageModel.LanguageModel, (model) =>
  Stream.runCollect(
    model.streamText({ prompt: "Hi", toolkit, disableToolCallResolution: true, toolCallValidation: "deferred" })
  )
)

const withModel =
  (http: ReturnType<typeof fakeHttp>, custom: ProviderSettings = settings) =>
  <A, E>(effect: Effect.Effect<A, E, LanguageModel.LanguageModel>) =>
    effect.pipe(Effect.provide(layer(custom).pipe(Layer.provide(http.layer))))

const hosts = (http: ReturnType<typeof fakeHttp>) => http.sent.map((request) => new URL(request.url).host)

describe("the OpenCode Go request", () => {
  it.effect("names the app, the thread's session, the model and the tools", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() => answer("Hello"))

      yield* ask.pipe(Effect.provideService(ProviderSession, sessionOfThread("abc")), withModel(http))

      const [request] = http.sent
      assert.ok(request)
      assert.strictEqual(request.url, "https://go.example/v1/chat/completions")
      assert.strictEqual(request.headers["user-agent"], "refood-agent/1.0")
      assert.strictEqual(request.headers["x-opencode-session"], "ses_abc")
      assert.strictEqual(request.headers["authorization"], "Bearer go-key")
      assert.deepInclude(request.body, {
        model: "go-model",
        stream: true,
        stream_options: { include_usage: true },
        tool_choice: "auto",
        tools: [
          {
            type: "function",
            function: { name: "rename_recipe", description: "Rename", parameters: { type: "object" } }
          }
        ]
      })
    })
  )

  it.effect("keeps one session for calls outside a thread", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() => answer("Hello"))

      yield* Effect.andThen(ask, ask).pipe(withModel(http))

      const [first, second] = http.sent.map((request) => request.headers["x-opencode-session"])
      assert.match(first ?? "", /^ses_refood_\d+$/u)
      assert.strictEqual(first, second)
    })
  )

  it.effect("sends images and video as data URLs, and asks for JSON by schema", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() =>
        Response.json({ choices: [{ message: { content: '{"dish":"borshch"}' }, finish_reason: "stop" }] })
      )

      const result = yield* Effect.flatMap(LanguageModel.LanguageModel, (model) =>
        model.generateObject({
          schema: Schema.Struct({ dish: Schema.String }),
          objectName: "recipe",
          prompt: [
            {
              role: "user",
              content: [
                { type: "file", mediaType: "image/webp", data: new Uint8Array([1, 2]) },
                { type: "file", mediaType: "video/mp4", data: new Uint8Array([3]) }
              ]
            }
          ]
        })
      ).pipe(withModel(http))

      assert.deepStrictEqual(result.value, { dish: "borshch" })
      const body = JSON.stringify(http.sent[0]?.body)
      assert.include(body, '{"type":"image_url","image_url":{"url":"data:image/webp;base64,AQI="}}')
      assert.include(body, '{"type":"video_url","video_url":{"url":"data:video/mp4;base64,Aw=="}}')
      assert.include(body, '"response_format":{"type":"json_object"}')
    })
  )
})

describe("the stream", () => {
  it.effect("assembles text, tool calls split over events, and usage", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() =>
        sse(
          delta({ content: "Ок" }),
          delta({ content: "ей" }),
          delta({ tool_calls: [{ index: 0, id: "c1", function: { name: "rename_recipe", arguments: '{"title":' } }] }),
          delta({ tool_calls: [{ index: 0, function: { arguments: '"Борщ"}' } }] }, "tool_calls"),
          { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } },
          "[DONE]"
        )
      )

      const parts = yield* ask.pipe(withModel(http))

      assert.deepStrictEqual(
        parts.flatMap((part) => (part.type === "text-delta" ? [part.delta] : [])),
        ["Ок", "ей"]
      )
      assert.deepStrictEqual(
        parts.flatMap((part) => (part.type === "tool-call" ? [[part.id, part.name, part.params]] : [])),
        [["c1", "rename_recipe", { title: "Борщ" }]]
      )
      assert.deepStrictEqual(
        parts.flatMap((part) => (part.type === "finish" ? [[part.reason, part.usage.inputTokens.total]] : [])),
        [["tool-calls", 12]]
      )
    })
  )

  it.effect("fails a cut-off stream, so its half-written tool call never runs", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() =>
        sse(delta({ tool_calls: [{ index: 0, id: "c1", function: { name: "rename_recipe", arguments: "{" } }] }))
      )

      const error = yield* Effect.flip(ask.pipe(withModel(http)))

      assert.strictEqual(error._tag, "AiError")
      assert.strictEqual(http.sent.length, 1)
    })
  )

  it.effect("gives up on a silent endpoint", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() => "silent")
      const alone = { ...settings, fallback: Option.none(), retries: 0 }

      const fiber = yield* Effect.forkChild(Effect.flip(ask.pipe(withModel(http, alone))))
      yield* TestClock.adjust("1 minute")

      assert.strictEqual((yield* Fiber.join(fiber))._tag, "AiError")
    })
  )

  it.effect("asks the fallback when the primary never answers", () =>
    Effect.gen(function* () {
      const http = fakeHttp((url) => (url.includes("go.example") ? "silent" : answer("Ok")))

      const fiber = yield* Effect.forkChild(ask.pipe(withModel(http)))
      yield* TestClock.adjust("46 seconds")
      yield* Fiber.join(fiber)

      assert.deepStrictEqual(hosts(http), ["go.example", "spare.example"])
    })
  )
})

const run = (http: ReturnType<typeof fakeHttp>, custom: ProviderSettings = settings) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.result(ask.pipe(withModel(http, custom))))
    yield* TestClock.adjust("10 seconds")
    return yield* Fiber.join(fiber)
  })

describe("failover", () => {
  it.effect("retries a rate limit, then asks the fallback with its own key and model", () =>
    Effect.gen(function* () {
      const http = fakeHttp((url) => (url.includes("go.example") ? new Response("", { status: 429 }) : answer("Ok")))

      const result = yield* run(http)

      assert.strictEqual(result._tag, "Success")
      assert.deepStrictEqual(hosts(http), ["go.example", "go.example", "go.example", "spare.example"])
      assert.strictEqual(http.sent[3]?.headers["authorization"], "Bearer spare-key")
      assert.deepInclude(http.sent[3]?.body, { model: "spare-model" })
    })
  )

  it.effect("goes straight to the fallback when the quota is used up", () =>
    Effect.gen(function* () {
      const http = fakeHttp((url) =>
        url.includes("go.example")
          ? new Response('{"error":{"message":"5-hour usage limit reached"}}', { status: 429 })
          : answer("Ok")
      )

      yield* run(http)

      assert.deepStrictEqual(hosts(http), ["go.example", "spare.example"])
    })
  )

  it.effect("fails over on a server error", () =>
    Effect.gen(function* () {
      const http = fakeHttp((url) => (url.includes("go.example") ? new Response("", { status: 503 }) : answer("Ok")))

      const result = yield* run(http)

      assert.strictEqual(result._tag, "Success")
      assert.strictEqual(hosts(http).at(-1), "spare.example")
    })
  )

  it.effect("does neither for a request the provider rejects", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() => new Response("", { status: 400 }))

      const result = yield* run(http)

      assert.strictEqual(result._tag, "Failure")
      assert.strictEqual(http.sent.length, 1)
    })
  )

  it.effect("reports the used-up quota when there is no fallback", () =>
    Effect.gen(function* () {
      const http = fakeHttp(() => new Response("", { status: 402 }))

      const result = yield* run(http, { ...settings, fallback: Option.none() })

      assert.strictEqual(result._tag === "Failure" ? result.failure.reason._tag : "", "QuotaExhaustedError")
    })
  )
})

const fromEnv = (env: Record<string, string>) =>
  providerSettingsFromEnv.pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })))

describe("provider settings", () => {
  it.effect("default to glm-5.3-flash on OpenCode Go without a fallback", () =>
    Effect.gen(function* () {
      const read = yield* fromEnv({ REFOOD_LLM_API_KEY: "k" })

      assert.strictEqual(read.primary.baseUrl, "https://opencode.ai/inference/go/openai/v1")
      assert.strictEqual(read.primary.model, "glm-5.3-flash")
      assert.ok(Option.isNone(read.fallback))
    })
  )

  it.effect("refuse a half-configured fallback", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        fromEnv({ REFOOD_LLM_API_KEY: "k", REFOOD_LLM_FALLBACK_BASE_URL: "https://spare.example/v1" })
      )

      assert.strictEqual(error._tag, "ConfigError")
    })
  )
})
