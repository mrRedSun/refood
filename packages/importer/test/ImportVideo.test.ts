/** A video ImportJob end to end: fake media tools, a scripted model, fake catalogue. */
import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { ImportSource, RecipeCatalogue } from "@refood/domain"
import { Effect, Layer, Logger, Option, Stream } from "effect"
import { AiError, LanguageModel } from "effect/ai"
import type { ImportUpdate } from "../src/Draft.ts"
import type { VideoExtraction, VideoIngredient } from "../src/Extraction.ts"
import { GuardedFetch } from "../src/GuardedFetch.ts"
import { ImportJob } from "../src/ImportJob.ts"
import { VideoCollector } from "../src/VideoCollector.ts"
import type { VideoSettings } from "../src/VideoSettings.ts"
import { fakeTools, type Scenario } from "./fakeTools.ts"

const heard = (
  name: string,
  quantity: number,
  quote: string | null,
  from: VideoIngredient["from"],
  seenAt: number | null = null
): VideoIngredient => ({ name, quantity, unit: "piece", quote, from, seenAt })

const recipe = (ingredients: readonly VideoIngredient[], steps: readonly string[] = ["Mix."]): VideoExtraction => ({
  found: true,
  title: "Secret-recipe pancakes",
  locale: "en",
  servings: 2,
  ingredients,
  steps,
  englishSearch: "pancakes"
})

/** Replies in order; "refused" is a provider rejecting the request itself. */
const scriptedModel = (replies: readonly (VideoExtraction | "refused")[]) => {
  const calls: LanguageModel.ProviderOptions[] = []
  const layer = Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) =>
        Effect.suspend(() => {
          calls.push(options)
          const reply = replies[calls.length - 1] ?? "refused"
          return reply === "refused"
            ? Effect.fail(
                AiError.make({ module: "test", method: "generateText", reason: new AiError.InvalidRequestError({}) })
              )
            : Effect.succeed([{ type: "text", text: JSON.stringify(reply) } as const])
        }),
      streamText: () => Stream.empty
    })
  )
  return { layer, calls }
}

const partsOf = (options: LanguageModel.ProviderOptions | undefined) =>
  (options?.prompt.content ?? []).flatMap((message) => (message.role === "user" ? message.content : []))

const mediaOf = (options: LanguageModel.ProviderOptions | undefined): readonly string[] =>
  partsOf(options).flatMap((part) => (part.type === "file" ? [part.mediaType] : []))

const run = (
  scenario: Scenario,
  replies: readonly (VideoExtraction | "refused")[],
  url = "https://www.instagram.com/reel/Abc123/?igsh=secret",
  change: Partial<VideoSettings> = {}
) =>
  Effect.gen(function* () {
    const tools = yield* fakeTools(scenario)
    const model = scriptedModel(replies)
    const layer = ImportJob.layer.pipe(
      Layer.provide([
        model.layer,
        Layer.succeed(GuardedFetch, { get: () => Effect.die("a video is not fetched as a page") }),
        Layer.succeed(RecipeCatalogue, {
          search: () => Effect.succeed([{ id: 1, title: "Pancakes", ingredients: ["milk"], steps: ["Fry."] }])
        }),
        VideoCollector.layerWith({ ...tools.settings, ...change })
      ]),
      Layer.provide(NodeServices.layer)
    )
    const updates = yield* Effect.gen(function* () {
      const job = yield* ImportJob
      return yield* Stream.runCollect(job.run(ImportSource.cases.Video.make({ url })))
    }).pipe(Effect.provide(layer))
    return { updates, model, tools }
  })

const tags = (updates: readonly ImportUpdate[]) =>
  updates.map((update) => (update._tag === "Progress" ? update.stage._tag : update._tag))

const draftOf = (updates: readonly ImportUpdate[]) => {
  const last = updates.at(-1)
  if (last?._tag !== "Completed") {
    throw new Error(`expected a completed draft, got ${String(last?._tag)}`)
  }
  return last.draft
}

const confidences = (updates: readonly ImportUpdate[]) =>
  draftOf(updates).ingredients.map((ingredient) => Option.getOrUndefined(ingredient.confidence))

const vtt = "WEBVTT\n\n00:00.000 --> 00:02.000\nadd 3 bananas\n"

describe("a video ImportJob", () => {
  it.live("goes through every stage and keeps only quotes it finds in the video's text", () =>
    Effect.gen(function* () {
      const { updates, model } = yield* run({ vtt }, [
        recipe([
          heard("eggs", 2, "2 eggs", "caption"),
          // Named the wrong section: it is in the transcript.
          heard("bananas", 3, "3 bananas", "comment"),
          heard("sugar", 4, "4 spoons of sugar", "caption", 1),
          heard("butter", 1, null, null, 2),
          heard("salt", 1, null, null, 99)
        ])
      ])
      assert.deepStrictEqual(tags(updates), [
        "Validating",
        "ReadingSource",
        "Downloading",
        "SamplingFrames",
        "Extracting",
        "Grounding",
        "Completed"
      ])
      const [eggs, bananas, sugar, butter, salt] = confidences(updates)
      assert.deepStrictEqual(eggs?._tag === "FromSource" ? [eggs.source, String(eggs.quote)] : eggs, [
        "caption",
        "2 eggs"
      ])
      assert.strictEqual(bananas?._tag === "FromSource" ? bananas.source : undefined, "transcript")
      // A fabricated quote stays an estimate, even with a frame claimed for it.
      assert.strictEqual(sugar?._tag, "Estimated")
      assert.deepStrictEqual(butter?._tag === "FromFrame" ? [butter.media, butter.index] : butter, ["frame", 1])
      assert.strictEqual(salt?._tag, "Estimated")
      assert.deepStrictEqual(draftOf(updates).sourceUrl, Option.some("https://www.instagram.com/reel/Abc123/"))
      assert.deepStrictEqual(mediaOf(model.calls[0]), ["image/jpeg", "image/jpeg"])
      assert.strictEqual(model.calls[0]?.tools.length, 0)
    })
  )

  it.live("sends the MP4 itself when it fits, and maps a second of it to a frame", () =>
    Effect.gen(function* () {
      const { updates, model } = yield* run({}, [recipe([heard("butter", 1, null, null, 3)])], undefined, {
        nativeVideoBytes: 1000
      })
      assert.deepStrictEqual(mediaOf(model.calls[0]), ["video/mp4"])
      const [butter] = confidences(updates)
      assert.strictEqual(butter?._tag === "FromFrame" ? butter.index : undefined, 1)
    })
  )

  it.live("falls back to frames when the provider refuses the video", () =>
    Effect.gen(function* () {
      const { updates, model } = yield* run(
        {},
        ["refused", recipe([heard("eggs", 2, "2 eggs", "caption")])],
        undefined,
        { nativeVideoBytes: 1000 }
      )
      assert.deepStrictEqual(model.calls.map(mediaOf), [["video/mp4"], ["image/jpeg", "image/jpeg"]])
      assert.strictEqual(confidences(updates)[0]?._tag, "FromSource")
    })
  )

  it.live("fills a missing method from the catalogue", () =>
    Effect.gen(function* () {
      const { updates } = yield* run({}, [recipe([heard("eggs", 2, "2 eggs", "caption")], [])])
      assert.deepStrictEqual(draftOf(updates).grounding, [
        { catalogueId: 1, title: "Pancakes", contributed: ["steps"] }
      ])
    })
  )

  it.live.each([
    ["an unsupported URL", {}, "https://instagram.com/share/reel/Abc123/", "unsupportedSource", 2],
    ["a live video", { metadata: { is_live: true } }, undefined, "unsupportedSource", 3],
    ["a video over the duration limit", { duration: "999" }, undefined, "tooLong", 4]
  ] as const)("fails %s with a typed reason, without asking the model", ([, scenario, url, reason, stages]) =>
    Effect.gen(function* () {
      const { updates, model } = yield* run(scenario, [], url)
      const last = updates.at(-1)
      assert.strictEqual(last?._tag === "Failed" ? last.reason : undefined, reason)
      // Only the duration limit is named to the Member.
      assert.strictEqual(
        last?._tag === "Failed" ? last.maxVideoSeconds : undefined,
        reason === "tooLong" ? 240 : undefined
      )
      assert.strictEqual(updates.length, stages)
      assert.strictEqual(model.calls.length, 0)
    })
  )

  it.live("logs nothing of the URL, the video's text or the model's output", () => {
    const logs: string[] = []
    const logger = Logger.layer([Logger.map(Logger.formatJson, (line) => void logs.push(line))])
    return Effect.gen(function* () {
      yield* run({ vtt }, [recipe([heard("bananas", 3, "3 bananas", "transcript")])])
      const logged = logs.join("\n")
      assert.include(logged, "import finished")
      for (const secret of ["instagram.com", "Abc123", "secret", "Secret", "banana", "борошна", "IMPORTED_MATERIAL"]) {
        assert.notInclude(logged, secret)
      }
    }).pipe(Effect.provide(logger))
  })
})
