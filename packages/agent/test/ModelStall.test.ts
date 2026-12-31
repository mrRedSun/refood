import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Layer, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { AgentRuntime } from "../src/index.ts"
import { borshch, outcomes, owner, tags, threadId, world } from "./fakes.ts"
import { providerOver } from "./support/FakeProvider.ts"

// The provider as it has been seen to stall: a whole tool call, then nothing but keep-alive
// comments, with no finish reason, usage or end marker.

const data = (delta: object, finishReason: string | null = null) =>
  `data: ${JSON.stringify({
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    model: "kimi-k3.2-flash",
    created: 1_767_225_600,
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`

const call = data({
  tool_calls: [
    {
      index: 0,
      id: "call_1",
      type: "function",
      function: { name: "update_recipe", arguments: JSON.stringify({ id: borshch, title: "Green borshch" }) }
    }
  ]
})

const stallsThenAnswers = () => {
  const seen = { requests: 0, closed: false }
  const encoder = new TextEncoder()
  const stalling = () => {
    let beating: ReturnType<typeof setInterval> | undefined
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(encoder.encode(call))
        beating = setInterval(() => {
          controller.enqueue(encoder.encode(": keep-alive\n\n"))
        }, 50)
      },
      cancel: () => {
        seen.closed = true
        clearInterval(beating)
      }
    })
  }
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.requests += 1
      return HttpClientResponse.fromWeb(
        request,
        new Response(seen.requests === 1 ? stalling() : `${data({ content: "Renamed." }, "stop")}data: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" }
        })
      )
    })
  )
  return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

describe("a stream that stays open with only keep-alive comments", () => {
  it.live("is closed, and its whole tool call runs", () =>
    Effect.gen(function* () {
      const http = stallsThenAnswers()
      const limits = { stallTimeout: Duration.millis(200) }
      const model = providerOver(http.layer).pipe(Layer.orDie)
      const { layer } = world({ model: { layer: model, asked: [] }, limits })

      const events = yield* Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(runtime.run({ viewer: owner, threadId, message: "Rename borshch", locale: "en" }))
      ).pipe(Effect.provide(layer))

      assert.deepStrictEqual(outcomes(events), ["update_recipe:succeeded"])
      assert.deepStrictEqual(tags(events).slice(-1), ["Done"])
      assert.isTrue(http.seen.closed)
    })
  )
})
