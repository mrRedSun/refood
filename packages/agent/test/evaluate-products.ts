// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It matches
// two shopping lists to Silpo's recorded answers (`fixtures/silpo-search.jsonl`) with the app's own
// matching code, needs no database and no Silpo account, and reads the model from the same
// `MODEL_*` variables as the app (`.env.example`). The key is never printed. It spends a little of
// the allowance: two calls per list and run.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm match:eval
//
// MATCH_RUNS (default 3) is how many times each list is matched, each with nothing remembered.
import { Config, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { readFile } from "node:fs/promises"
import { ModelProviderLive, ModelProviderSettings, ProductMatcherLive } from "../src/index.ts"
import { evaluate, type Evaluation, lists, readRecorded, report, summary } from "./support/productEvaluation.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const runs = yield* Config.Int("MATCH_RUNS").pipe(Config.withDefault(3))
  const text = yield* Effect.tryPromise(() =>
    readFile(new URL("fixtures/silpo-search.jsonl", import.meta.url), "utf8")
  )
  const recorded = yield* readRecorded(text)
  console.log(
    `model ${settings.primary.model}, reasoning effort ${String(settings.primary.reasoningEffort._tag === "Some" ? settings.primary.reasoningEffort.value : "default")}, ${String(runs)} runs`
  )
  const all: Evaluation[] = []
  for (const list of lists) {
    for (let run = 1; run <= runs; run += 1) {
      const evaluation = yield* evaluate(recorded, list).pipe(
        // A new matcher each time, so no search words carry over between runs.
        Effect.provide(Layer.fresh(ProductMatcherLive))
      )
      console.log(report(`${list.name} run ${String(run)}`, evaluation))
      all.push(evaluation)
    }
  }
  console.log(summary(all))
}).pipe(
  Effect.provide(Layer.mergeAll(Model, SecureRandom.layerWebCrypto)),
  Effect.provide(ModelProviderSettings.layer)
)

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The evaluation failed")
  process.exitCode = 1
})
