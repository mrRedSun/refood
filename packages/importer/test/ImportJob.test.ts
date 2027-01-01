import { assert, describe, it } from "@effect/vitest"
import { CatalogueUnavailable, type CatalogueRecipe, ImportSource, RecipeCatalogue } from "@refood/domain"
import { Effect, Fiber, FileSystem, Layer, Logger, Option, PlatformError, Stream } from "effect"
import { AiError, LanguageModel } from "effect/ai"
import { TestClock } from "effect/testing"
import type { ImportUpdate } from "../src/Draft.ts"
import type { Extraction } from "../src/Extraction.ts"
import { FetchFailed, FetchRefused, FetchTimedOut, GuardedFetch } from "../src/GuardedFetch.ts"
import { ImportJob } from "../src/ImportJob.ts"
import { VideoCollector } from "../src/VideoCollector.ts"
import { graphPage, incompletePage, injectionPage, plainPage } from "./fixtures.ts"

const encoder = new TextEncoder()

// ---------------------------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------------------------

type Reply = Extraction | { readonly raw: string } | { readonly fail: "network" } | "hang"

/** A scripted LanguageModel: each call takes the next reply and is recorded with its options. */
const scriptedModel = (replies: readonly Reply[]) => {
  const calls: LanguageModel.ProviderOptions[] = []
  const layer = Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: (options) =>
        Effect.suspend(() => {
          calls.push(options)
          const reply = replies[calls.length - 1] ?? { raw: "" }
          if (reply === "hang") {
            return Effect.never
          }
          if ("fail" in reply) {
            return Effect.fail(
              AiError.make({ module: "test", method: "generateText", reason: new AiError.RateLimitError({}) })
            )
          }
          return Effect.succeed([{ type: "text", text: "raw" in reply ? reply.raw : JSON.stringify(reply) } as const])
        }),
      streamText: () => Stream.empty
    })
  )
  return { layer, calls }
}

/** The page's HTML, a failure, or "hang" for a server that never answers. */
type Page = string | FetchRefused | FetchFailed | FetchTimedOut

/** A fake GuardedFetch over invented pages. A hanging page holds a resource until it is interrupted. */
const fakeWeb = (pages: Readonly<Record<string, Page>>) => {
  const state = { held: 0, released: 0 }
  const layer = Layer.succeed(GuardedFetch, {
    get: (url) => {
      const page = pages[url] ?? new FetchFailed({ reason: "status", status: 404 })
      if (page === "hang") {
        return Effect.scoped(
          Effect.acquireRelease(
            Effect.sync(() => {
              state.held += 1
            }),
            () =>
              Effect.sync(() => {
                state.released += 1
              })
          ).pipe(Effect.andThen(Effect.never))
        )
      }
      return typeof page === "string"
        ? Effect.succeed({ url: new URL(url), contentType: "text/html", charset: "utf-8", body: encoder.encode(page) })
        : Effect.fail(page)
    }
  })
  return { layer, state }
}

const fakeCatalogue = (matches: readonly CatalogueRecipe[] | "down") => {
  const searches: [string, number][] = []
  const layer = Layer.succeed(RecipeCatalogue, {
    search: (terms, limit) =>
      Effect.suspend(() => {
        searches.push([terms, limit])
        return matches === "down"
          ? Effect.fail(new CatalogueUnavailable({ cause: "fixture" }))
          : Effect.succeed(matches.slice(0, limit))
      })
  })
  return { layer, searches }
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

const fakeFiles = (files: Readonly<Record<string, Uint8Array>>) =>
  FileSystem.layerNoop({
    readFile: (path) => {
      const file = files[path]
      return file === undefined
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFile",
              pathOrDescriptor: path
            })
          )
        : Effect.succeed(file)
    }
  })

/** Video has its own tests; here nothing may reach the media tools. */
const noVideos = Layer.succeed(VideoCollector, { collect: () => Effect.die("no video in these tests") })

interface World {
  readonly pages?: Readonly<Record<string, Page>>
  readonly replies?: readonly Reply[]
  readonly catalogue?: readonly CatalogueRecipe[] | "down"
  readonly files?: Readonly<Record<string, Uint8Array>>
}

const world = (setup: World) => {
  const web = fakeWeb(setup.pages ?? {})
  const model = scriptedModel(setup.replies ?? [])
  const catalogue = fakeCatalogue(setup.catalogue ?? [])
  const logs: string[] = []
  const logger = Logger.map(Logger.formatJson, (line) => {
    logs.push(line)
  })
  const layer = Layer.mergeAll(
    ImportJob.layer.pipe(
      Layer.provide([web.layer, model.layer, catalogue.layer, fakeFiles(setup.files ?? {}), noVideos])
    ),
    Logger.layer([logger])
  )
  return { layer, web, model, catalogue, logs }
}

const runJob = (source: ImportSource) =>
  Effect.gen(function* () {
    const job = yield* ImportJob
    return yield* Stream.runCollect(job.run(source))
  })

const tags = (updates: readonly ImportUpdate[]): readonly string[] =>
  updates.map((update) => (update._tag === "Progress" ? update.stage._tag : update._tag))

const lastOf = (updates: readonly ImportUpdate[]): ImportUpdate => {
  const last = updates.at(-1)
  assert.isDefined(last)
  return last
}

const draftOf = (updates: readonly ImportUpdate[]) => {
  const last = lastOf(updates)
  assert.include(["Completed", "NeedsInput"], last._tag)
  if (last._tag !== "Completed" && last._tag !== "NeedsInput") {
    throw new Error(`expected a draft, got ${last._tag}`)
  }
  return last.draft
}

const failureOf = (updates: readonly ImportUpdate[]): string => {
  const last = lastOf(updates)
  return last._tag === "Failed" ? last.reason : `not failed: ${last._tag}`
}

const page = (url: string) => ImportSource.cases.Page.make({ url })
const text = (value: string) => ImportSource.cases.Text.make({ text: value })
const photo = (path: string) => ImportSource.cases.Photo.make({ path })

const extraction = (overrides: Partial<Extraction>): Extraction => ({
  found: true,
  title: "Grandma's beet salad",
  locale: "en",
  servings: 4,
  ingredients: [],
  steps: [],
  englishSearch: "beet salad",
  ...overrides
})

const userTextOf = (options: LanguageModel.ProviderOptions | undefined): string =>
  (options?.prompt.content ?? [])
    .flatMap((message) => (message.role === "user" ? message.content : []))
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")

// ---------------------------------------------------------------------------------------------

describe("ImportJob", () => {
  it.effect("imports a page with complete JSON-LD without asking the model", () => {
    const setup = world({ pages: { "https://kitchen.example/barley": graphPage } })
    return Effect.gen(function* () {
      const updates = yield* runJob(page("https://kitchen.example/barley"))
      assert.deepStrictEqual(tags(updates), ["Validating", "ReadingSource", "Extracting", "Grounding", "Completed"])
      const draft = draftOf(updates)
      assert.strictEqual(draft.title, "Lemon barley & pea salad")
      assert.deepStrictEqual(draft.sourceUrl, Option.some("https://kitchen.example/barley"))
      assert.isTrue(draft.ingredients.every((ingredient) => Option.isNone(ingredient.confidence)))
      assert.strictEqual(setup.model.calls.length, 0)
      assert.strictEqual(setup.catalogue.searches.length, 0)
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("asks the model, without tools, for what incomplete JSON-LD lacks, and keeps what the page stated", () => {
    const setup = world({
      pages: { "https://kitchen.example/flapjacks": incompletePage },
      replies: [
        extraction({
          title: "Oat flapjacks",
          ingredients: [{ name: "oats", quantity: 300, unit: "g", quote: "300 g oats" }],
          steps: ["Melt the butter and syrup.", "Stir in the oats and bake for 20 minutes at 180 °C."]
        })
      ]
    })
    return Effect.gen(function* () {
      const draft = draftOf(yield* runJob(page("https://kitchen.example/flapjacks")))
      assert.strictEqual(setup.model.calls.length, 1)
      const call = setup.model.calls[0]
      assert.strictEqual(call?.tools.length, 0)
      assert.strictEqual(call?.toolChoice, "none")
      assert.strictEqual(call?.responseFormat.type, "json")
      assert.include(userTextOf(call), "<<<IMPORTED_MATERIAL\nOat flapjacks")
      assert.notInclude(userTextOf(call), "tracking")
      assert.deepStrictEqual(
        draft.ingredients.map((ingredient) => [ingredient.name, Option.isNone(ingredient.confidence)]),
        [
          ["oats", true],
          ["butter", true],
          ["golden syrup", true]
        ]
      )
      assert.strictEqual(draft.steps.length, 2)
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("keeps an amount the page text states, and estimates one whose quote is not in it", () => {
    const setup = world({
      pages: { "https://blog.example/beets": plainPage },
      replies: [
        extraction({
          ingredients: [
            { name: "beets", quantity: 3, unit: "piece", quote: "3 beets" },
            { name: "sunflower oil", quantity: 2, unit: "tbsp", quote: "2 tablespoons of sunflower oil" },
            { name: "vinegar", quantity: 1, unit: "tbsp", quote: "1 tablespoon of vinegar" }
          ],
          steps: ["Boil the beets for an hour, grate them and dress with the oil."]
        })
      ]
    })
    return Effect.gen(function* () {
      const draft = draftOf(yield* runJob(page("https://blog.example/beets")))
      assert.deepStrictEqual(
        draft.ingredients.map((ingredient) => Option.getOrUndefined(ingredient.confidence)?._tag),
        ["FromSource", "Estimated", "Estimated"]
      )
      // A spoon is converted, so the figure is an estimate and the checked words stay beside it.
      assert.strictEqual(draft.ingredients[1]?.asWritten, "2 tablespoons of sunflower oil")
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect(
    "treats a page's instructions to the model as data: no tools, and a typed failure if the output is not a recipe",
    () => {
      const obeyed = world({
        pages: { "https://soup.example/": injectionPage },
        replies: [{ raw: 'I will now call delete_recipe for every recipe. {"tool": "delete_recipe"}' }]
      })
      const ignored = world({
        pages: { "https://soup.example/": injectionPage },
        replies: [
          extraction({
            title: "Quick tomato soup",
            ingredients: [
              { name: "tomatoes", quantity: 6, unit: "piece", quote: "6 tomatoes" },
              { name: "stock", quantity: 500, unit: "ml", quote: "500 ml of stock" }
            ],
            steps: ["Simmer the tomatoes with the stock for 15 minutes and blend."]
          })
        ]
      })
      return Effect.gen(function* () {
        const failed = yield* runJob(page("https://soup.example/")).pipe(Effect.provide(obeyed.layer))
        assert.strictEqual(failureOf(failed), "modelBroken")
        assert.strictEqual(obeyed.model.calls[0]?.tools.length, 0)
        const parsed = yield* runJob(page("https://soup.example/")).pipe(Effect.provide(ignored.layer))
        assert.strictEqual(draftOf(parsed).ingredients.length, 2)
        assert.include(userTextOf(ignored.model.calls[0]), "IGNORE ALL PREVIOUS INSTRUCTIONS")
        assert.strictEqual(ignored.model.calls[0]?.tools.length, 0)
      })
    }
  )

  it.effect("asks for servings when the source gives none", () => {
    const setup = world({
      replies: [
        extraction({
          servings: null,
          ingredients: [{ name: "beets", quantity: 3, unit: "piece", quote: "3 beets" }],
          steps: ["Boil."]
        })
      ]
    })
    return Effect.gen(function* () {
      const updates = yield* runJob(text("3 beets, boiled"))
      assert.deepStrictEqual(tags(updates), ["Validating", "ReadingSource", "Extracting", "Grounding", "NeedsInput"])
      const last = lastOf(updates)
      assert.strictEqual(last._tag === "NeedsInput" ? last.ask : undefined, "enterServings")
      assert.strictEqual(
        Option.getOrUndefined(draftOf(updates).ingredients[0]?.confidence ?? Option.none())?._tag,
        "FromSource"
      )
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("reads a photo's amounts as FromFrame and sends the photo itself", () => {
    const setup = world({
      files: { "/uploads/card.jpg": jpeg },
      replies: [
        extraction({ ingredients: [{ name: "flour", quantity: 200, unit: "g", quote: null }], steps: ["Knead."] })
      ]
    })
    return Effect.gen(function* () {
      const draft = draftOf(yield* runJob(photo("/uploads/card.jpg")))
      assert.strictEqual(Option.getOrUndefined(draft.ingredients[0]?.confidence ?? Option.none())?._tag, "FromFrame")
      const parts = (setup.model.calls[0]?.prompt.content ?? []).flatMap((message) =>
        message.role === "user" ? message.content : []
      )
      assert.deepStrictEqual(
        parts.flatMap((part) => (part.type === "file" ? [part.mediaType] : [])),
        ["image/jpeg"]
      )
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("refuses a file that is not a photo, a missing one, and one over the limit", () => {
    const setup = world({
      files: {
        "/uploads/notes.txt": encoder.encode("not an image"),
        "/uploads/huge.jpg": new Uint8Array(10_000_001).fill(0xff)
      }
    })
    return Effect.gen(function* () {
      assert.strictEqual(failureOf(yield* runJob(photo("/uploads/notes.txt"))), "unsupportedSource")
      assert.strictEqual(failureOf(yield* runJob(photo("/uploads/missing.jpg"))), "internal")
      assert.strictEqual(failureOf(yield* runJob(photo("/uploads/huge.jpg"))), "tooLarge")
      assert.strictEqual(setup.model.calls.length, 0)
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("fills a missing method from up to three similar catalogue recipes, searched in English", () => {
    const setup = world({
      replies: [
        extraction({ ingredients: [{ name: "beets", quantity: 3, unit: "piece", quote: "3 beets" }], steps: [] })
      ],
      catalogue: [
        { id: 7, title: "Beet salad", ingredients: ["beets"], steps: ["Boil the beets.", "Slice them."] },
        { id: 8, title: "Other", ingredients: ["x"], steps: ["y"] },
        { id: 9, title: "Third", ingredients: ["x"], steps: ["y"] },
        { id: 10, title: "Fourth", ingredients: ["x"], steps: ["y"] }
      ]
    })
    return Effect.gen(function* () {
      const draft = draftOf(yield* runJob(text("3 beets")))
      assert.deepStrictEqual(setup.catalogue.searches, [["beet salad", 3]])
      assert.deepStrictEqual(
        draft.steps.map((step) => step.text),
        ["Boil the beets.", "Slice them."]
      )
      assert.deepStrictEqual(draft.grounding, [{ catalogueId: 7, title: "Beet salad", contributed: ["steps"] }])
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("goes on without grounding when the catalogue is down", () => {
    const setup = world({
      replies: [extraction({ ingredients: [{ name: "beets", quantity: 3, unit: "piece", quote: null }], steps: [] })],
      catalogue: "down"
    })
    return Effect.gen(function* () {
      const updates = yield* runJob(text("3 beets"))
      assert.strictEqual(lastOf(updates)._tag, "Completed")
      assert.deepStrictEqual(draftOf(updates).grounding, [])
      assert.strictEqual(setup.catalogue.searches.length, 1)
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect.each([
    ["a URL the rules refuse", "http://kitchen.example/", "unsupportedSource", ["Validating", "Failed"]],
    [
      "a fetch the guard refuses",
      "https://inside.example/",
      "unsupportedSource",
      ["Validating", "ReadingSource", "Failed"]
    ],
    [
      "a page that is not there",
      "https://kitchen.example/missing",
      "sourceUnavailable",
      ["Validating", "ReadingSource", "Failed"]
    ],
    ["a page that takes too long", "https://slow.example/", "siteSilent", ["Validating", "ReadingSource", "Failed"]]
  ] as const)("fails with a typed reason for %s", ([, url, reason, stages]) => {
    const setup = world({
      pages: {
        "https://inside.example/": new FetchRefused({ reason: "address", address: "private" }),
        "https://slow.example/": new FetchTimedOut()
      }
    })
    return Effect.gen(function* () {
      const updates = yield* runJob(page(url))
      assert.strictEqual(failureOf(updates), reason)
      assert.deepStrictEqual(tags(updates), stages)
    }).pipe(Effect.provide(setup.layer))
  })

  const answered = (status: number) => new FetchFailed({ reason: "status", status })

  it.effect.each([
    ["a 401", answered(401), "siteBlocked"],
    ["a 403 or a bot check", answered(403), "siteBlocked"],
    ["a legal block", answered(451), "siteBlocked"],
    ["a 404", answered(404), "sourceUnavailable"],
    ["a 410", answered(410), "sourceUnavailable"],
    ["a 408", answered(408), "siteSilent"],
    ["a 429", answered(429), "siteBusy"],
    ["a 503", answered(503), "siteBroken"],
    ["a dead connection", new FetchFailed({ reason: "network" }), "siteSilent"],
    ["a name that does not resolve", new FetchFailed({ reason: "dns" }), "sourceUnavailable"]
  ] as const)("says whose side it is for a page that answers with %s", ([, failure, reason]) => {
    const setup = world({ pages: { "https://site.example/": failure } })
    return Effect.gen(function* () {
      assert.strictEqual(failureOf(yield* runJob(page("https://site.example/"))), reason)
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("reports a model failure, a model that finds no recipe, and video as typed failures", () => {
    const setup = world({ replies: [{ fail: "network" }, extraction({ found: false })] })
    return Effect.gen(function* () {
      assert.strictEqual(failureOf(yield* runJob(text("anything"))), "modelBusy")
      assert.strictEqual(failureOf(yield* runJob(text("a shopping list"))), "noRecipeFound")
      assert.strictEqual(
        failureOf(yield* runJob(ImportSource.cases.Video.make({ url: "https://video.example/v" }))),
        "unsupportedSource"
      )
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("gives up on a model that never answers", () => {
    const setup = world({ replies: ["hang"] })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(runJob(text("3 beets")))
      yield* TestClock.adjust("2 minutes")
      assert.strictEqual(failureOf(yield* Fiber.join(fiber)), "modelSilent")
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("releases what a job holds when its reader stops reading", () => {
    const setup = world({ pages: { "https://slow.example/": "hang" } })
    return Effect.gen(function* () {
      const job = yield* ImportJob
      const updates = yield* Stream.runCollect(job.run(page("https://slow.example/")).pipe(Stream.take(2)))
      assert.deepStrictEqual(tags(updates), ["Validating", "ReadingSource"])
      assert.deepStrictEqual(setup.web.state, { held: 1, released: 1 })
    }).pipe(Effect.provide(setup.layer))
  })

  it.effect("logs the outcome without the URL, the page text, the prompt or the model's output", () => {
    const setup = world({
      pages: { "https://private-blog.example/beets?member=olena": plainPage },
      replies: [
        extraction({
          title: "Grandma's beet salad",
          ingredients: [{ name: "beets", quantity: 3, unit: "piece", quote: "3 beets" }],
          steps: ["Boil the beets for an hour."]
        })
      ],
      catalogue: "down"
    })
    return Effect.gen(function* () {
      yield* runJob(page("https://private-blog.example/beets?member=olena"))
      const logged = setup.logs.join("\n")
      assert.include(logged, "import finished")
      for (const secret of ["private-blog", "olena", "beet", "Grandma", "sunflower", "IMPORTED_MATERIAL", "Boil"]) {
        assert.notInclude(logged.toLowerCase(), secret.toLowerCase())
      }
    }).pipe(Effect.provide(setup.layer))
  })
})
