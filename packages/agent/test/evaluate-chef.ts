// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It asks the
// chef a fixed set of questions in English and Ukrainian over an empty kitchen, needs no database,
// and reads the model from the same `MODEL_*` variables as the app (`.env.example`). The key is
// never printed. It spends a little of the allowance.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm chef:eval
//
// EVAL_CONCURRENCY (default 6) questions run at a time, each given up after EVAL_PATIENCE_SECONDS
// (default 150).
import { Config, Duration, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { evaluate } from "./support/chefEvaluation.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const concurrency = yield* Config.Int("EVAL_CONCURRENCY").pipe(Config.withDefault(6))
  const patience = yield* Config.Int("EVAL_PATIENCE_SECONDS").pipe(Config.withDefault(150))
  console.log(
    `Model ${settings.primary.model}, reasoning effort ${settings.reasoningEffort._tag === "Some" ? settings.reasoningEffort.value : "the provider's default"}`
  )
  const measured = yield* evaluate(Model, {
    concurrency,
    patience: Duration.seconds(patience),
    print: (line) => {
      console.log(line)
    }
  })
  const failed = measured.filter((turn) => turn.outcome !== "done").length
  console.log(`${String(measured.length - failed)} of ${String(measured.length)} questions answered`)
  return failed === 0 ? 0 : 1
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
