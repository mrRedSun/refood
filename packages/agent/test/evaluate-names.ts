// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It asks the
// chef for 20 dinners and breakfasts in English and Ukrainian and prints the exact and plainer names
// each dish's photo would be looked up by, for a person to read. It needs no database, asks no photo
// source, and reads the model from the same `MODEL_*` variables as the app (`.env.example`). The key
// is never printed. It spends a little of the allowance.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm names:eval
//
// EVAL_CONCURRENCY (default 3) requests run at a time, each given up after EVAL_PATIENCE_SECONDS
// (default 150).
import { Config, Duration, Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { evaluateNames } from "./support/namesEvaluation.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const concurrency = yield* Config.Int("EVAL_CONCURRENCY").pipe(Config.withDefault(3))
  const patience = yield* Config.Int("EVAL_PATIENCE_SECONDS").pipe(Config.withDefault(150))
  console.log(
    `Model ${settings.primary.model}, reasoning effort ${Option.getOrElse(settings.primary.reasoningEffort, () => "the provider's default")}`
  )
  yield* evaluateNames(Model, {
    concurrency: Math.max(1, concurrency),
    patience: Duration.seconds(patience),
    print: (line) => {
      console.log(line)
    }
  })
  return 0
}).pipe(
  Effect.provide(ModelProviderSettings.layer),
  // A settings error may repeat a value, so it is not printed.
  Effect.catch(() =>
    Effect.sync(() => {
      console.error("Check the MODEL_* and EVAL_* variables: MODEL_API_KEY is required.")
      return 2
    })
  )
)

process.exitCode = await Effect.runPromise(program)
