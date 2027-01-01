// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It tells the
// chef sentences about food in English and Ukrainian, each over a Pantry in memory, and compares the
// Pantry left behind with the expected one. It needs no database and reads the model from the same
// `MODEL_*` variables as the app (`.env.example`). The key is never printed. It spends a little of
// the allowance, and takes about a minute.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm pantry:eval
//
// EVAL_CONCURRENCY (default 6) sentences run at a time, each given up after EVAL_PATIENCE_SECONDS
// (default 60). EVAL_ONLY keeps the sentences whose text holds it,
// and EVAL_REPEAT asks each of them that many times.
import { Config, Duration, Effect, Layer, Logger, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { cases, judge, report } from "./support/pantryEvaluation.ts"
import { refusedByTool } from "./support/refusals.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const concurrency = yield* Config.Int("EVAL_CONCURRENCY").pipe(Config.withDefault(6))
  const patience = yield* Config.Int("EVAL_PATIENCE_SECONDS").pipe(Config.withDefault(60))
  const only = yield* Config.String("EVAL_ONLY").pipe(Config.withDefault(""))
  const repeat = yield* Config.Int("EVAL_REPEAT").pipe(Config.withDefault(1))
  console.log(
    `Model ${settings.primary.model}, reasoning effort ${Option.getOrElse(settings.primary.reasoningEffort, () => "the provider's default")}`
  )
  const judged = yield* Effect.forEach(
    cases
      .filter((asked) => asked.message.includes(only))
      .flatMap((asked) => Array.from({ length: Math.max(1, repeat) }, () => asked)),
    (asked) =>
      judge(Model, asked, Duration.seconds(patience)).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            console.log(report(result))
          })
        )
      ),
    { concurrency: Math.min(6, Math.max(1, concurrency)) }
  )
  const passed = judged.filter((result) => result.problems.length === 0).length
  console.log(refusedByTool(judged.flatMap((result) => result.outcomes)))
  console.log(`${String(passed)} of ${String(judged.length)} sentences left the Pantry as expected`)
  return passed === judged.length ? 0 : 1
}).pipe(
  // The chef's own log lines would bury the results, which say why each sentence failed.
  Effect.provide(Logger.layer([])),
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
