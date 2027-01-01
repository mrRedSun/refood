// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It asks for
// the figures of 30 foods the built-in list lacks, in two calls, and prints one line per food. It
// needs no database and reads the model from the same `MODEL_*` variables as the app
// (`.env.example`). The key is never printed. It takes about a minute.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm foods:eval
import { Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { FoodEstimatorLive, ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { evaluateFoods } from "./support/foodEvaluation.ts"

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  console.log(`Model ${settings.primary.model}`)
  yield* evaluateFoods((line) => {
    console.log(line)
  }).pipe(
    Effect.provide(FoodEstimatorLive),
    Effect.provide(ModelProviderLive),
    Effect.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto))
  )
  return 0
}).pipe(
  Effect.provide(ModelProviderSettings.layer),
  // A settings error may repeat a value, so it is not printed.
  Effect.catch(() =>
    Effect.sync(() => {
      console.error("Check the MODEL_* variables: MODEL_API_KEY is required.")
      return 2
    })
  )
)

process.exitCode = await Effect.runPromise(program)
