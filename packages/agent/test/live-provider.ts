// An opt-in check against the real provider, outside `pnpm check`. It sends one short request
// and one translation with the app's headers, and reports what came back. It holds no credentials:
// the key comes from the environment.
//
//   OPENCODE_GO_API_KEY=... node packages/agent/test/live-provider.ts
//
// MODEL_BASE_URL and MODEL_MODEL point it at another OpenAI-compatible endpoint or model.
import { RecipeRevisionId, RecipeTranslator } from "@refood/domain"
import { Duration, Effect, Layer, Option, Redacted } from "effect"
import { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, HttpClient } from "effect/http"
import {
  defaultModel,
  ModelProviderLive,
  ModelProviderSettings,
  openCodeGoBaseUrl,
  RecipeTranslatorLive,
  userAgent
} from "../src/index.ts"

const key = process.env["OPENCODE_GO_API_KEY"] ?? ""
if (key === "") {
  console.log("Set OPENCODE_GO_API_KEY to run the live provider check.")
  process.exit(0)
}

const settings = Layer.succeed(ModelProviderSettings, {
  primary: {
    baseUrl: process.env["MODEL_BASE_URL"] ?? openCodeGoBaseUrl,
    apiKey: Redacted.make(key),
    model: process.env["MODEL_MODEL"] ?? defaultModel,
    reasoningEffort: Option.none()
  },
  fallback: Option.none(),
  userAgent,
  requestTimeout: Duration.seconds(90),
  maxResponseBytes: 16_000_000,
  retries: 1
})

/** Fetch, with the header names of every request printed, never their values. */
const Http = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.tapRequest((request) =>
      Effect.sync(() => {
        const names = Object.keys(request.headers).sort()
        const required = ["authorization", "user-agent", "x-opencode-session"]
        const missing = required.filter((name) => !names.includes(name))
        console.log(
          `request headers: ${names.join(", ")}${missing.length > 0 ? ` (missing ${missing.join(", ")})` : ""}`
        )
      })
    )
  )
).pipe(Layer.provide(FetchHttpClient.layer))

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(settings, Http, SecureRandom.layerWebCrypto)))
const Translator = RecipeTranslatorLive.pipe(
  Layer.provide(Layer.mergeAll(Model, settings, SecureRandom.layerWebCrypto))
)

const program = Effect.gen(function* () {
  const reply = yield* LanguageModel.generateText({ prompt: "Answer with the single word: ready" })
  console.log(`generateText finished with ${reply.finishReason}: ${reply.text.slice(0, 40)}`)
  const translator = yield* RecipeTranslator
  const translated = yield* translator.translate({
    revisionId: RecipeRevisionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a99"),
    from: "en",
    to: "uk",
    text: {
      title: "Cottage cheese pancakes",
      steps: [{ text: "Mix the curd cheese with flour." }, { text: "Fry over low heat." }]
    }
  })
  console.log(`translation (${translator.version}): ${JSON.stringify(translated)}`)
}).pipe(Effect.provide(Layer.mergeAll(Model, Translator)))

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
