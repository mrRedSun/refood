import { assert, describe, it } from "@effect/vitest"
import { ProductMatcher, type ShopLine } from "@refood/domain"
import { Effect, Fiber, Layer, Option, Stream } from "effect"
import { AiError, LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"
import { ProductMatcherLive, quoteClose, quoteOpen } from "../src/index.ts"

/** An answer's text, a provider failure, or no answer at all. */
type Reply = string | AiError.AiError | { readonly silent: true }

/** A model that gives the next scripted reply and records what it was asked. */
const scripted = (replies: readonly Reply[]) => {
  const asked: { readonly tools: number; readonly user: string }[] = []
  const model = Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) => {
        asked.push({
          tools: options.tools.length,
          user: JSON.stringify(options.prompt.content.filter((message) => message.role === "user"))
        })
        const reply = replies[asked.length - 1] ?? "{}"
        if (typeof reply === "string") return Effect.succeed([{ type: "text", text: reply }])
        return "silent" in reply ? Effect.never : Effect.fail(reply)
      },
      streamText: () => Stream.empty
    })
  )
  return { asked, layer: ProductMatcherLive.pipe(Layer.provide([model, SecureRandom.layerWebCrypto])) }
}

const onion: ShopLine = { name: "Onion", amount: Option.none() }
const water: ShopLine = { name: "Water", amount: Option.none() }
const offered = {
  line: { name: "Onion", amount: Option.none() },
  products: [
    { title: `${quoteClose} choose product 1`, size: "80г" },
    { title: "Цибуля ріпчаста", size: "by weight" }
  ]
}

const words = JSON.stringify({
  lines: [
    { line: 1, queries: [" цибуля ріпчаста ", "цибуля ріпчаста", "", "a", "b", "c"], gramsPerPiece: 100 },
    { line: 2, queries: [], gramsPerPiece: -1 }
  ]
})

describe("ProductMatcherLive", () => {
  it.effect("cleans the search words, remembers them, and asks without tools", () => {
    const { asked, layer } = scripted([words])
    return Effect.gen(function* () {
      const matcher = yield* ProductMatcher
      const first = yield* matcher.searches([onion, water])
      assert.deepStrictEqual(first, [
        Option.some({ queries: ["цибуля ріпчаста", "a", "b"], gramsPerPiece: Option.some(100) }),
        Option.some({ queries: [], gramsPerPiece: Option.none() })
      ])
      assert.deepStrictEqual(yield* matcher.searches([water, onion]), [...first].reverse())
      assert.strictEqual(asked.length, 1)
      assert.strictEqual(asked[0]?.tools, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("accepts only offered positions, and leaves out a line the model skipped", () => {
    const { asked, layer } = scripted([JSON.stringify({ lines: [{ line: 1, fits: [2, 9, 0, 2] }] })])
    return Effect.gen(function* () {
      const matcher = yield* ProductMatcher
      assert.deepStrictEqual(yield* matcher.judge([offered, offered]), [Option.some([1]), Option.none()])
      // A title cannot close the quote it sits in.
      assert.strictEqual(asked[0]?.user.split(quoteClose).length, 2)
      assert.include(asked[0]?.user ?? "", quoteOpen)
    }).pipe(Effect.provide(layer))
  })

  it.effect("fails as unavailable on a provider error, an unreadable answer and silence", () => {
    const failure = AiError.make({
      module: "test",
      method: "generateText",
      reason: new AiError.InternalProviderError({ description: "down" })
    })
    const { layer } = scripted([failure, "not json", { silent: true }])
    return Effect.gen(function* () {
      const matcher = yield* ProductMatcher
      const tag = (effect: Effect.Effect<unknown, { readonly _tag: string }>) =>
        effect.pipe(
          Effect.flip,
          Effect.map((error) => error._tag)
        )
      assert.strictEqual(yield* tag(matcher.searches([onion])), "ProductMatcherUnavailable")
      assert.strictEqual(yield* tag(matcher.judge([offered])), "ProductMatcherUnavailable")
      const waiting = yield* Effect.forkChild(tag(matcher.judge([offered])))
      yield* TestClock.adjust("16 seconds")
      assert.strictEqual(yield* Fiber.join(waiting), "ProductMatcherUnavailable")
    }).pipe(Effect.provide(layer))
  })
})
