import { assert, describe, it } from "@effect/vitest"
import { Servings } from "@refood/domain"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { ChefApi, type ChefQuestion } from "../src/features/cooking/api/ChefApi.ts"
import { recipeIds } from "./kitchen.ts"

const question: ChefQuestion = {
  recipeId: recipeIds.syrnyky,
  revisionId: recipeIds.second,
  step: 1,
  servings: Servings.make(2),
  locale: "en",
  question: "Butter instead?"
}

const answering = (events: readonly unknown[]) =>
  ChefApi.layer("https://refood.example.org").pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
                status: 200,
                headers: { "content-type": "text/event-stream" }
              })
            )
          )
        )
      )
    )
  )

const ask = (events: readonly unknown[]) => {
  const pieces: string[] = []
  return Effect.gen(function* () {
    yield* (yield* ChefApi).ask(question, (piece) => {
      pieces.push(piece)
    })
    return pieces
  }).pipe(Effect.provide(answering(events)))
}

describe("Ask Chef over server-sent events", () => {
  it.effect("hands over each piece of the answer", () =>
    Effect.gen(function* () {
      const pieces = yield* ask([
        { _tag: "TextDelta", text: "Yes, " },
        { _tag: "TextDelta", text: "melt it." },
        { _tag: "Done" }
      ])
      assert.deepStrictEqual(pieces, ["Yes, ", "melt it."])
    })
  )

  it.effect("tells a model failure, a vanished Recipe and a cut connection apart", () =>
    Effect.gen(function* () {
      const reason = (events: readonly unknown[]) => Effect.map(Effect.flip(ask(events)), (failure) => failure.reason)
      assert.strictEqual(yield* reason([{ _tag: "Failed", reason: "unavailable" }]), "unavailable")
      assert.strictEqual(yield* reason([{ _tag: "Failed", reason: "notFound" }]), "notFound")
      assert.strictEqual(yield* reason([{ _tag: "TextDelta", text: "Yes" }]), "lost")
      assert.strictEqual(yield* reason([]), "lost")
    })
  )
})
