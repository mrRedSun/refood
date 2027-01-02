import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Layer, Logger, Stream } from "effect"
import { TestClock } from "effect/testing"
import { AgentRuntime } from "../src/index.ts"
import { borshch, fakeKitchen, outcomes, owner, tags, threadId, world } from "./fakes.ts"
import { type Answer, providerOver, scriptedHttpClient, testSettings } from "./support/FakeProvider.ts"

// The runtime over the real provider layer and a scripted endpoint: what a Member gets when the
// provider cuts an answer off or refuses one.

const chunk = (delta: object, finishReason: string | null = null) => ({
  id: "chatcmpl-test",
  object: "chat.completion.chunk",
  model: "kimi-k3.2-flash",
  created: 1_767_225_600,
  choices: [{ index: 0, delta, finish_reason: finishReason }]
})

const sse = (...chunks: readonly object[]): Answer => ({
  status: 200,
  text: [...chunks.map((value) => JSON.stringify(value)), "[DONE]"].map((data) => `data: ${data}\n\n`).join(""),
  headers: { "content-type": "text/event-stream" }
})

const toolCall = {
  tool_calls: [
    {
      index: 0,
      id: "call_1",
      type: "function",
      function: { name: "update_recipe", arguments: JSON.stringify({ id: borshch, title: "Green borshch" }) }
    }
  ]
}

const rateLimited = (headers: Readonly<Record<string, string>> = {}): Answer => ({
  status: 429,
  json: { error: { message: "Rate limit exceeded", type: "rate_limit_error", code: "rate_limit_exceeded" } },
  headers
})

const spent: Answer = {
  status: 429,
  json: { error: { message: "No allowance left", type: "insufficient_quota", code: "insufficient_quota" } }
}

/** One turn against the scripted endpoint, with time moved past every retry. */
const turn = (...answers: readonly Answer[]) =>
  Effect.gen(function* () {
    const http = scriptedHttpClient(answers)
    const kitchen = fakeKitchen()
    const model = providerOver(http.layer, { ...testSettings, maxResponseBytes: 20_000 })
    // The scripted answers are read through real promises, which the test clock does not wait for.
    const limits = {
      silenceTimeout: Duration.minutes(2),
      stallTimeout: Duration.minutes(2),
      textStallTimeout: Duration.minutes(2)
    }
    const layer = world({ model: { layer: model.pipe(Layer.orDie), asked: [] }, kitchen, limits }).layer
    const fiber = yield* Effect.forkChild(
      Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(runtime.run({ viewer: owner, threadId, message: "Rename borshch", locale: "en" }))
      ).pipe(Effect.provide(layer))
    )
    yield* TestClock.adjust("1 minute")
    return { events: yield* Fiber.join(fiber), seen: http.seen, kitchen }
  })

const incomplete = { _tag: "Failed", reason: "replyIncomplete" } as const

describe("a turn over the provider", () => {
  it.effect("says in the log that an answer went past the size limit", () =>
    Effect.gen(function* () {
      const logged: unknown[] = []
      const long = sse(chunk({ content: "a".repeat(30_000) }, "stop"))
      yield* turn(long).pipe(Effect.provide(Logger.layer([Logger.make(({ message }) => void logged.push(message))])))

      assert.include(JSON.stringify(logged), "InvalidOutputError")
      assert.include(JSON.stringify(logged), "the response went past the size limit")
    })
  )

  it.effect("runs a streamed tool call, with the thread as the session and a bounded answer", () =>
    Effect.gen(function* () {
      const { events, seen } = yield* turn(
        sse(chunk(toolCall), chunk({}, "tool_calls")),
        sse(chunk({ content: "Renamed." }, "stop"))
      )

      assert.deepStrictEqual(outcomes(events), ["update_recipe:succeeded"])
      assert.deepStrictEqual(tags(events).slice(-2), ["Checkpoint", "Done"])
      assert.strictEqual(seen[0]?.headers["x-opencode-session"], threadId)
      assert.strictEqual(seen[0]?.body["max_tokens"], 16_000)
    })
  )

  for (const [name, answer] of [
    ["cut off with no text", sse(chunk({}, "length"))],
    ["blocked by a content filter", sse(chunk({}, "content_filter"))],
    ["empty", sse(chunk({}, "stop"))],
    ["ended without finishing", { status: 200, text: "", headers: { "content-type": "text/event-stream" } }]
  ] satisfies readonly (readonly [string, Answer])[]) {
    it.effect(`says so when the answer is ${name}`, () =>
      Effect.gen(function* () {
        const { events } = yield* turn(answer)

        assert.deepStrictEqual(events, [incomplete])
      })
    )
  }

  it.effect("keeps the text of a cut off answer and says that it was cut off", () =>
    Effect.gen(function* () {
      const { events } = yield* turn(sse(chunk({ content: "First, chop" }, "length")))

      assert.deepStrictEqual(events, [
        { _tag: "TextDelta", text: "First, " },
        { _tag: "TextDelta", text: "chop" },
        incomplete
      ])
    })
  )

  it.effect("never runs a tool call from a cut off answer", () =>
    Effect.gen(function* () {
      const { events, kitchen } = yield* turn(sse(chunk(toolCall), chunk({}, "length")))

      assert.deepStrictEqual(events.at(-1), incomplete)
      assert.deepStrictEqual(kitchen.calls, [])
    })
  )

  it.effect("retries an ordinary rate limit and does not call it a spent quota", () =>
    Effect.gen(function* () {
      const { events, seen } = yield* turn(rateLimited())

      assert.strictEqual(seen.length, 3)
      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "modelBusy" }])
    })
  )

  it.effect("does not wait out a long Retry-After", () =>
    Effect.gen(function* () {
      const { seen } = yield* turn(rateLimited({ "retry-after": "3600" }))

      assert.strictEqual(seen.length, 1)
    })
  )

  it.effect("names a spent quota by its error code", () =>
    Effect.gen(function* () {
      const { events } = yield* turn(spent)

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "quotaExhausted" }])
    })
  )

  it.effect("reads no more of an error body than the limit", () =>
    Effect.gen(function* () {
      const { events } = yield* turn({ status: 500, text: "x".repeat(100_000) })

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "modelBroken" }])
    })
  )

  it.effect("stops reading a stream at the limit", () =>
    Effect.gen(function* () {
      const { events } = yield* turn(sse(chunk({ content: "a".repeat(30_000) }, "stop")))

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "modelBroken" }])
    })
  )
})
