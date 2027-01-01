// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It asks the
// chef to fill a cart with a week's shopping of 35 ingredients over a made-up Silpo: once as it is,
// once with the search as it was before (one query per call), and once cut short by a limit and
// then asked to go on; and it asks the chef to take out of a cart of 45 products what is at home.
// Name one or more of batch, oneByOne, limit and pantry to run only those. It needs no database and no Silpo account, and reads the model from the same
// `MODEL_*` variables as the app (`.env.example`). The key is never printed. A run takes under four
// minutes and spends some of the allowance.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && node packages/agent/test/evaluate-cart.ts
//
// In the api image, which carries no tests, mount this directory over packages/agent/test:
//
//   docker run --rm --env MODEL_API_KEY -v "$PWD/packages/agent/test:/app/packages/agent/test:ro" \
//     <api image> node /app/packages/agent/test/evaluate-cart.ts
import { Duration, Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { evaluateCart, type Variant } from "./support/cartEvaluation.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const every: readonly Variant[] = ["batch", "oneByOne", "limit", "pantry"]
const named = every.filter((variant) => process.argv.includes(variant))
const variants = named.length > 0 ? named : every

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const effort = Option.getOrElse(settings.primary.reasoningEffort, () => "default")
  console.log(`model ${settings.primary.model}, reasoning effort ${effort}`)
  yield* Effect.forEach(
    variants,
    (variant) =>
      // The delay stands for Silpo's own answer time; a turn is given up before the run takes four minutes.
      Effect.map(
        evaluateCart(Model, variant, { latency: Duration.millis(700), patience: Duration.seconds(200) }),
        (report) => {
          console.log(report)
        }
      ),
    { concurrency: variants.length, discard: true }
  )
}).pipe(Effect.provide(ModelProviderSettings.layer))

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The evaluation failed")
  process.exitCode = 1
})
