import { Effect, Layer, Stream } from "effect"
import { LanguageModel, type Response } from "effect/ai"

export type Script = Stream.Stream<Response.StreamPartEncoded>

const finish = (reason: Response.FinishReason): Response.StreamPartEncoded => ({
  type: "finish",
  reason,
  usage: {
    inputTokens: { total: 10, uncached: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: undefined, reasoning: undefined }
  }
})

export const says = (text: string): Script =>
  Stream.make<readonly Response.StreamPartEncoded[]>(
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    finish("stop")
  )

export const callsTool = (name: string, params: unknown): Script =>
  Stream.make<readonly Response.StreamPartEncoded[]>(
    { type: "tool-call", id: `call_${name}`, name, params },
    finish("tool-calls")
  )

/** A model that answers each streamed call with the next script, and keeps what it was asked. */
export const scriptedModel = () => {
  const scripts: Script[] = []
  const prompts: string[] = []
  const layer = Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: () => Effect.die(new Error("Not part of this test")),
      streamText: (options) =>
        Stream.suspend(() => {
          prompts.push(JSON.stringify(options.prompt.content))
          return scripts.shift() ?? Stream.die(new Error("No scripted answer is left"))
        })
    })
  )
  return { layer, scripts, prompts }
}
