import { assert, describe, it } from "@effect/vitest"
import { Servings } from "@refood/domain"
import { Effect, Fiber, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { RecipeApi, type ImportProgress } from "../src/features/recipes/api/RecipeApi.ts"
import { recipeIds } from "./kitchen.ts"

type Answer = readonly [status: number, body: string, contentType?: string]

const json = (status: number, body: unknown): Answer => [status, JSON.stringify(body), "application/json"]

const view = (stage: unknown, recipeId: string | null = null) => ({ jobId: recipeIds.job, stage, recipeId })

const sse = (...views: readonly unknown[]): Answer => [
  200,
  views.map((each) => `data: ${JSON.stringify(each)}\n\n`).join(""),
  "text/event-stream"
]

/** An api that gives each `METHOD path` its answers in turn, repeating the last one. */
const answering = (table: Readonly<Record<string, readonly Answer[]>>) => {
  const seen: string[] = []
  const client = HttpClient.make((request, url) => {
    const key = `${request.method} ${url.pathname}`
    const answers = table[key] ?? []
    const [status, body, contentType] =
      answers[Math.min(seen.filter((other) => other === key).length, answers.length - 1)] ?? json(404, {})
    seen.push(key)
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(status === 204 ? null : body, { status, headers: { "content-type": contentType ?? "" } })
      )
    )
  })
  return {
    seen,
    layer: RecipeApi.layer("https://refood.example.org").pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, client))
    )
  }
}

const events = `GET /api/imports/${recipeIds.job}/events`

const followed = Effect.gen(function* () {
  const stages: ImportProgress["stage"]["_tag"][] = []
  const recipes = yield* RecipeApi
  yield* recipes.followImport(recipeIds.job, (progress) => {
    stages.push(progress.stage._tag)
  })
  return stages
})

/**
 * The fiber's result, moving the test clock on while it works. Response bodies are read through real
 * promises, so each step also lets the event loop turn.
 */
const settle = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.gen(function* () {
    while (fiber.pollUnsafe() === undefined) {
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 0)
          })
      )
      yield* TestClock.adjust("1 second")
    }
    return yield* Fiber.join(fiber)
  })

describe("RecipeApi over /api/imports/*", () => {
  it.effect("starts an import from a link and from a photo, and says when too many are running", () => {
    const api = answering({
      "POST /api/imports": [json(202, { id: recipeIds.job })],
      "POST /api/imports/photo": [json(202, { id: recipeIds.job }), json(429, { _tag: "ImportBusy" })]
    })
    return Effect.gen(function* () {
      const recipes = yield* RecipeApi
      assert.strictEqual(yield* recipes.startImport({ _tag: "Page", url: "https://example.org/r" }), recipeIds.job)
      const file = new Blob([new Uint8Array([1])], { type: "image/jpeg" })
      assert.strictEqual(yield* recipes.startImport({ _tag: "Photo", file }), recipeIds.job)
      assert.strictEqual((yield* Effect.flip(recipes.startImport({ _tag: "Photo", file })))._tag, "ImportsBusy")
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("opens a dropped progress stream again and ends at the final stage", () => {
    const api = answering({
      [events]: [
        sse(view({ _tag: "Downloading" })),
        sse(view({ _tag: "Downloading" }), view({ _tag: "Completed" }, recipeIds.syrnyky))
      ]
    })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(followed)
      assert.deepStrictEqual(yield* settle(fiber), ["Downloading", "Downloading", "Completed"])
      assert.strictEqual(api.seen.length, 2)
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("stops trying after a few connections that bring nothing new", () => {
    const api = answering({ [events]: [sse(view({ _tag: "Extracting" }))] })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.flip(followed))
      assert.strictEqual((yield* settle(fiber))._tag, "ApiUnavailable")
      // The first connection brought the stage, so four more follow it.
      assert.strictEqual(api.seen.length, 5)
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("does not retry a job that is gone", () => {
    const api = answering({ [events]: [json(404, { _tag: "ImportJobNotFound" })] })
    return Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(followed))._tag, "ImportGone")
      assert.strictEqual(api.seen.length, 1)
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("gives a waiting job its servings, and cancels one", () => {
    const api = answering({
      [`PUT /api/imports/${recipeIds.job}/servings`]: [
        json(200, view({ _tag: "Grounding" })),
        json(409, { _tag: "ImportNotWaiting" })
      ],
      [`POST /api/imports/${recipeIds.job}/cancel`]: [[204, ""]]
    })
    return Effect.gen(function* () {
      const recipes = yield* RecipeApi
      const progress = yield* recipes.supplyServings(recipeIds.job, Servings.make(4))
      assert.strictEqual(progress.stage._tag, "Grounding")
      const late = yield* Effect.flip(recipes.supplyServings(recipeIds.job, Servings.make(4)))
      assert.strictEqual(late._tag, "ImportMovedOn")
      yield* recipes.cancelImport(recipeIds.job)
    }).pipe(Effect.provide(api.layer))
  })
})
