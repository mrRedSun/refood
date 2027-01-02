import { assert, describe, it } from "@effect/vitest"
import { AgentEvent, ChatMessageId, ChatThreadId, RecipeId, RecipeRevisionId, Servings } from "@refood/domain"
import { Duration, Effect, Fiber, Layer, Schema, Stream, Option } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { WebApi } from "../src/api/WebApi.ts"
import { ChefApi } from "../src/features/cooking/api/ChefApi.ts"
import { RecipeApi } from "../src/features/recipes/api/RecipeApi.ts"
import { recipeIds } from "./kitchen.ts"
import { planIds } from "./planFixtures.ts"

const base = "https://refood.example.org"

/**
 * A server with nothing to say at first: as the real one, it sends no response at all until it
 * writes its first event, `after` the request.
 */
const slow = (after: Duration.Input, event: unknown) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sleep(after).pipe(
        Effect.as(
          HttpClientResponse.fromWeb(
            request,
            new Response(`data: ${JSON.stringify(event)}\n\n`, {
              status: 200,
              headers: { "content-type": "text/event-stream" }
            })
          )
        )
      )
    )
  )

/** The fiber's end, moving the test clock on while real promises read the response body. */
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

const thread = Schema.decodeUnknownSync(ChatThreadId)(planIds.thread)
const messageId = ChatMessageId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5d01")
const done = { _tag: "Done" }

const turn = Effect.gen(function* () {
  const api = yield* WebApi
  return yield* Stream.runCollect(api.turn(thread, "Plan dinner", [], "en", messageId))
})

describe("a call that answers with a stream", () => {
  it.effect("waits past the ordinary limit for a turn and a tapped change to begin", () =>
    Effect.gen(function* () {
      const events = yield* settle(yield* Effect.forkChild(turn))
      assert.deepStrictEqual(events, [Schema.decodeUnknownSync(AgentEvent)(done)])
      const applied = Effect.gen(function* () {
        const api = yield* WebApi
        return yield* Stream.runCollect(api.apply({ tool: "delete_recipe", input: {} }, Option.none()))
      })
      assert.lengthOf(yield* settle(yield* Effect.forkChild(applied)), 1)
    }).pipe(Effect.provide(WebApi.layer(base).pipe(Layer.provide(slow("12 seconds", done)))))
  )

  it.effect("waits as long for Ask Chef", () =>
    Effect.gen(function* () {
      const chef = yield* ChefApi
      const asked = chef.ask(
        {
          recipeId: RecipeId.make(planIds.recipe),
          revisionId: RecipeRevisionId.make(planIds.revision),
          step: 0,
          servings: Servings.make(2),
          locale: "en",
          question: "How hot?"
        },
        () => undefined
      )
      yield* settle(yield* Effect.forkChild(asked))
    }).pipe(Effect.provide(ChefApi.layer(base).pipe(Layer.provide(slow("12 seconds", done)))))
  )

  it.effect("waits as long for an import's progress", () =>
    Effect.gen(function* () {
      const recipes = yield* RecipeApi
      const stages: string[] = []
      const followed = recipes.followImport(recipeIds.job, (progress) => {
        stages.push(progress.stage._tag)
      })
      yield* settle(yield* Effect.forkChild(followed))
      assert.deepStrictEqual(stages, ["Completed"])
    }).pipe(
      Effect.provide(
        RecipeApi.layer(base).pipe(
          Layer.provide(slow("12 seconds", { jobId: recipeIds.job, stage: { _tag: "Completed" }, recipeId: null }))
        )
      )
    )
  )

  it.effect("gives up on one that never begins", () =>
    Effect.gen(function* () {
      const failure = yield* settle(yield* Effect.forkChild(Effect.flip(turn)))
      assert.strictEqual(failure._tag, "ApiUnavailable")
    }).pipe(Effect.provide(WebApi.layer(base).pipe(Layer.provide(slow("1 minute", done)))))
  )
})
