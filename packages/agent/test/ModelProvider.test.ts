import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Fiber, Option, Redacted, Schema } from "effect"
import { LanguageModel } from "effect/ai"
import { TestClock } from "effect/testing"
import { defaultModel, ModelProviderSettings, openCodeGoBaseUrl, withModelSession } from "../src/index.ts"
import { completion, providerOver, scriptedHttpClient, testSettings } from "./support/FakeProvider.ts"

const Greeting = Schema.Struct({ greeting: Schema.String })

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

const errorBody = (code: string, message = "refused") => ({ error: { message, type: code, code } })

/** Generates text over a scripted client and returns the outcome with the requests the client saw. */
const generate = (
  script: Parameters<typeof scriptedHttpClient>[0],
  settings = testSettings,
  session: Option.Option<string> = Option.none()
) => {
  const http = scriptedHttpClient(script)
  const call = LanguageModel.generateText({ prompt: "Say hello" })
  return Effect.result(
    Option.match(session, { onNone: () => call, onSome: (id) => call.pipe(withModelSession(id)) })
  ).pipe(
    Effect.provide(providerOver(http.layer, settings)),
    Effect.map((result) => ({ result, seen: http.seen }))
  )
}

describe("the model provider", () => {
  it.effect("sends the key, the app's User-Agent and the session to the chat completions endpoint", () =>
    Effect.gen(function* () {
      const { result, seen } = yield* generate([completion("Привіт")], testSettings, Option.some("thread-session-1"))
      assert.isTrue(result._tag === "Success" && result.success.text === "Привіт")
      assert.strictEqual(seen.length, 1)
      const request = seen[0]
      assert.isDefined(request)
      assert.strictEqual(request.url, "https://go.example.test/v1/chat/completions")
      assert.strictEqual(request.headers["authorization"], "Bearer primary-key")
      assert.strictEqual(request.headers["user-agent"], "refood/0.0.0")
      assert.strictEqual(request.headers["x-opencode-session"], "thread-session-1")
      assert.strictEqual(request.body["model"], "kimi-k3.2-flash")
      assert.isArray(request.body["messages"])
      assert.isUndefined(request.body["tools"])
    })
  )

  it.effect("sends each endpoint its own reasoning effort, and none where it has none", () =>
    Effect.gen(function* () {
      const unset = yield* generate([completion("a")], testSettings, Option.none())
      assert.notProperty(unset.seen[0]?.body, "reasoning_effort")
      const both = (fallback: Option.Option<"high">) =>
        generate(
          [{ status: 429, json: { error: { code: "insufficient_quota" } } }, completion("b")],
          {
            ...testSettings,
            retries: 0,
            primary: { ...testSettings.primary, reasoningEffort: Option.some("low") },
            fallback: Option.some({
              ...testSettings.primary,
              baseUrl: "https://payg.example.test/v1",
              reasoningEffort: fallback
            })
          },
          Option.none()
        )
      const own = yield* both(Option.some("high"))
      assert.deepStrictEqual(
        own.seen.map((request) => request.body["reasoning_effort"]),
        ["low", "high"]
      )
      const without = yield* both(Option.none())
      assert.strictEqual(without.seen[0]?.body["reasoning_effort"], "low")
      assert.notProperty(without.seen[1]?.body, "reasoning_effort")
    })
  )

  it.effect("gives requests outside a session a random session each", () =>
    Effect.gen(function* () {
      const http = scriptedHttpClient([completion("one")])
      yield* Effect.gen(function* () {
        yield* LanguageModel.generateText({ prompt: "first" })
        yield* LanguageModel.generateText({ prompt: "second" })
      }).pipe(Effect.provide(providerOver(http.layer)))
      const [first, second] = http.seen.map((request) => request.headers["x-opencode-session"] ?? "")
      assert.match(first ?? "", uuid)
      assert.match(second ?? "", uuid)
      assert.notStrictEqual(first, second)
    })
  )

  it.effect("asks for a JSON schema when a structured object is wanted, and parses the answer", () =>
    Effect.gen(function* () {
      const http = scriptedHttpClient([completion(JSON.stringify({ greeting: "Добрий день" }))])
      const response = yield* LanguageModel.generateObject({ prompt: "Greet", schema: Greeting }).pipe(
        Effect.provide(providerOver(http.layer))
      )
      assert.strictEqual(response.value.greeting, "Добрий день")
      const format = http.seen[0]?.body["response_format"]
      assert.isTrue(typeof format === "object" && format !== null && "type" in format && format.type === "json_schema")
    })
  )

  it.effect("retries a server error and then succeeds", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(generate([{ status: 502, text: "bad gateway" }, completion("ok")]))
      yield* TestClock.adjust("10 seconds")
      const { result, seen } = yield* Fiber.join(fiber)
      assert.strictEqual(result._tag, "Success")
      assert.strictEqual(seen.length, 2)
    })
  )

  it.effect("gives up on a server error after its retries, as an internal provider error", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(generate([{ status: 503, json: errorBody("overloaded") }]))
      yield* TestClock.adjust("1 minute")
      const { result, seen } = yield* Fiber.join(fiber)
      assert.isTrue(result._tag === "Failure" && result.failure.reason._tag === "InternalProviderError")
      assert.strictEqual(seen.length, 3)
    })
  )

  it.effect("does not retry a refused key", () =>
    Effect.gen(function* () {
      const { result, seen } = yield* generate([{ status: 401, json: errorBody("invalid_api_key") }])
      assert.isTrue(result._tag === "Failure" && result.failure.reason._tag === "AuthenticationError")
      assert.strictEqual(seen.length, 1)
    })
  )

  it.effect("names a spent allowance as such", () =>
    Effect.gen(function* () {
      const { result, seen } = yield* generate([{ status: 429, json: errorBody("insufficient_quota") }], {
        ...testSettings,
        retries: 0
      })
      assert.isTrue(result._tag === "Failure" && result.failure.reason._tag === "QuotaExhaustedError")
      assert.strictEqual(seen.length, 1)
    })
  )

  it.effect("times out an attempt that never answers, and retries it", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(generate(["hang"]))
      yield* TestClock.adjust("5 minutes")
      const { result, seen } = yield* Fiber.join(fiber)
      assert.isTrue(result._tag === "Failure" && result.failure.reason._tag === "NetworkError")
      assert.strictEqual(seen.length, 3)
    })
  )

  it.effect("refuses a response body over the limit, whether declared or not", () =>
    Effect.gen(function* () {
      const long = completion("a".repeat(20_000))
      const { result } = yield* generate([long])
      assert.isTrue(result._tag === "Failure" && result.failure.reason._tag === "InvalidOutputError")
      const declared = yield* generate([{ ...long, headers: { "content-length": "20000" } }])
      assert.isTrue(declared.result._tag === "Failure" && declared.result.failure.reason._tag === "InvalidOutputError")
    })
  )

  it.effect("hands a spent allowance to the fallback endpoint, with its own key and model", () =>
    Effect.gen(function* () {
      const settings = {
        ...testSettings,
        retries: 0,
        fallback: Option.some({
          baseUrl: "https://payg.example.test/api/v1",
          apiKey: Redacted.make("fallback-key"),
          model: "kimi-k3.2-flash-payg",
          reasoningEffort: Option.none()
        })
      }
      const { result, seen } = yield* generate(
        [{ status: 429, json: errorBody("insufficient_quota") }, completion("from the fallback")],
        settings
      )
      assert.isTrue(result._tag === "Success" && result.success.text === "from the fallback")
      assert.deepStrictEqual(
        seen.map((request) => [request.url, request.headers["authorization"], request.body["model"]]),
        [
          ["https://go.example.test/v1/chat/completions", "Bearer primary-key", "kimi-k3.2-flash"],
          ["https://payg.example.test/api/v1/chat/completions", "Bearer fallback-key", "kimi-k3.2-flash-payg"]
        ]
      )

      const refused = yield* generate([{ status: 400, json: errorBody("invalid_request") }], settings)
      assert.isTrue(refused.result._tag === "Failure" && refused.result.failure.reason._tag === "InvalidRequestError")
      assert.strictEqual(refused.seen.length, 1)
    })
  )
})

describe("the provider settings", () => {
  const read = (env: Record<string, string>) =>
    Effect.result(ModelProviderSettings.config.parse(ConfigProvider.fromEnv({ env })))

  it.effect("default to kimi-k3.2-flash on OpenCode Go, with only a key given", () =>
    Effect.gen(function* () {
      const result = yield* read({ MODEL_API_KEY: "a-key" })
      assert.strictEqual(result._tag, "Success")
      if (result._tag === "Success") {
        assert.strictEqual(result.success.primary.baseUrl, openCodeGoBaseUrl)
        assert.strictEqual(result.success.primary.model, defaultModel)
        // Room for the longest answer the chef allows, streamed.
        assert.isAtLeast(result.success.maxResponseBytes, 16_000 * 300)
        assert.isTrue(Option.isNone(result.success.fallback))
        assert.strictEqual(Redacted.value(result.success.primary.apiKey), "a-key")
      }
    })
  )

  it.effect("take a fallback only when all of it is given, over https", () =>
    Effect.gen(function* () {
      const full = yield* read({
        MODEL_API_KEY: "a-key",
        MODEL_FALLBACK_BASE_URL: "https://payg.example.test/v1/",
        MODEL_FALLBACK_API_KEY: "another-key",
        MODEL_FALLBACK_MODEL: "kimi-k3.2-flash"
      })
      assert.isTrue(full._tag === "Success" && Option.isSome(full.success.fallback))
      if (full._tag === "Success" && Option.isSome(full.success.fallback)) {
        assert.strictEqual(full.success.fallback.value.baseUrl, "https://payg.example.test/v1")
      }
      const partial = yield* read({ MODEL_API_KEY: "a-key", MODEL_FALLBACK_BASE_URL: "https://payg.example.test/v1" })
      assert.strictEqual(partial._tag, "Failure")
      const efforts = (given: Record<string, string>) =>
        Effect.map(
          read({
            MODEL_API_KEY: "a-key",
            MODEL_FALLBACK_BASE_URL: "https://payg.example.test/v1",
            MODEL_FALLBACK_API_KEY: "another-key",
            MODEL_FALLBACK_MODEL: "other",
            ...given
          }),
          (result) =>
            result._tag === "Success" && Option.isSome(result.success.fallback)
              ? [result.success.primary, result.success.fallback.value].map((endpoint) =>
                  Option.getOrNull(endpoint.reasoningEffort)
                )
              : []
        )
      assert.deepStrictEqual(yield* efforts({}), ["low", null])
      assert.deepStrictEqual(yield* efforts({ MODEL_REASONING_EFFORT: "high" }), ["high", "high"])
      assert.deepStrictEqual(yield* efforts({ MODEL_REASONING_EFFORT: "default" }), [null, null])
      const unknown = yield* read({ MODEL_API_KEY: "a-key", MODEL_REASONING_EFFORT: "lots" })
      assert.strictEqual(unknown._tag, "Failure")
      const plain = yield* read({ MODEL_API_KEY: "a-key", MODEL_BASE_URL: "http://go.example.test/v1" })
      assert.strictEqual(plain._tag, "Failure")
    })
  )
})
