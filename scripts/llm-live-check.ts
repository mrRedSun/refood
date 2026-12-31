/**
 * Opt-in check of the model provider: that the endpoint accepts refood's headers and answers text
 * and image input. It is not part of `pnpm check`, and it spends a little of the allowance. It reads
 * the same `MODEL_*` settings as the app (`.env.example`).
 *
 * Run with your own key, kept out of the shell history:
 *
 *   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm llm:live
 *
 * It exits with status 1 when any call fails.
 */
import { Effect, Layer } from "effect"
import { LanguageModel, type Prompt } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ModelProviderLive, ModelProviderSettings } from "../packages/agent/src/index.ts"

/** A 16 by 16 red square. */
const redSquare =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP4z8BAEiJN9aiGUQ1DSgMAR/n/AeMXNtsAAAAASUVORK5CYII="

const questions: readonly (readonly [string, readonly Prompt.UserMessagePartEncoded[]])[] = [
  ["text", [{ type: "text", text: "Відповідай одним словом: якого кольору сметана?" }]],
  [
    "image",
    [
      { type: "text", text: "What colour is this square? One word." },
      { type: "file", mediaType: "image/png", data: redSquare }
    ]
  ]
]

const Model = ModelProviderLive.pipe(
  Layer.provide(Layer.mergeAll(ModelProviderSettings.layer, FetchHttpClient.layer, SecureRandom.layerWebCrypto))
)

const program = Effect.gen(function* () {
  const model = yield* LanguageModel.LanguageModel
  let failed = 0
  for (const [name, content] of questions) {
    yield* model.generateText({ prompt: [{ role: "user", content }] }).pipe(
      Effect.flatMap((response) => Effect.log(`${name}: ${response.text}`)),
      Effect.catch((error) =>
        Effect.andThen(
          Effect.sync(() => {
            failed += 1
          }),
          Effect.logError(`${name}: ${error.message}`)
        )
      )
    )
  }
  return failed === 0 ? 0 : 1
}).pipe(Effect.provide(Model))

process.exitCode = await Effect.runPromise(program)
