// An opt-in check against the real model, outside `pnpm check`. It asks the chef in English and in
// Ukrainian what to cook in 30 minutes, over an empty kitchen, and records how complete the
// suggested Recipes are and how long the first card takes. It holds no credentials: the key comes
// from the environment.
//
//   OPENCODE_GO_API_KEY=... node packages/agent/test/live-recipes.ts
//
// MODEL_BASE_URL and MODEL_MODEL point it at another OpenAI-compatible endpoint or model.
import { chefStandardProblems, type Locale, type RecipeContent } from "@refood/domain"
import { Clock, Duration, Effect, Layer, Option, Redacted, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import {
  AgentRuntime,
  defaultModel,
  ModelProviderLive,
  ModelProviderSettings,
  openCodeGoBaseUrl,
  userAgent
} from "../src/index.ts"
import { fakeKitchen, owner, threadId, world } from "./fakes.ts"

const key = process.env["OPENCODE_GO_API_KEY"] ?? ""
if (key === "") {
  console.log("Set OPENCODE_GO_API_KEY to run the live Recipe check.")
  process.exit(0)
}

const settings = Layer.succeed(ModelProviderSettings, {
  primary: {
    baseUrl: process.env["MODEL_BASE_URL"] ?? openCodeGoBaseUrl,
    apiKey: Redacted.make(key),
    model: process.env["MODEL_MODEL"] ?? defaultModel
  },
  fallback: Option.none(),
  reasoningEffort: Option.none(),
  userAgent,
  requestTimeout: Duration.seconds(90),
  maxResponseBytes: 2_000_000,
  retries: 1
})

const Model = ModelProviderLive.pipe(
  Layer.provide(Layer.mergeAll(settings, FetchHttpClient.layer, SecureRandom.layerWebCrypto))
)

const questions: readonly (readonly [Locale, string])[] = [
  ["en", "What can I cook in 30 minutes?"],
  ["uk", "Що можна приготувати за 30 хвилин?"]
]

const described = (content: RecipeContent) => {
  const problems = chefStandardProblems(content)
  return [
    `  ${content.title}: ${String(content.ingredients.length)} ingredients, ${String(content.steps.length)} steps,`,
    ` ${String(content.totalMinutes ?? "?")} min, ${String(content.tips?.length ?? 0)} tips`,
    problems.length === 0 ? ", complete" : `\n    ${problems.map((problem) => problem.message).join("\n    ")}`
  ].join("")
}

const check = (locale: Locale, message: string) =>
  Effect.gen(function* () {
    const { layer } = world({ model: { layer: Model, asked: [] }, kitchen: fakeKitchen({ definitions: [] }) })
    /** The latest content of each suggestion, by card. */
    const suggested = new Map<string, RecipeContent>()
    const failures: string[] = []
    let text = ""
    let firstCard: number | undefined
    const started = yield* Clock.currentTimeMillis
    yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runForEach(runtime.run({ viewer: owner, threadId, message, locale }), (event) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (event._tag === "Card" && event.card._tag === "Suggestion") {
            firstCard ??= now - started
            suggested.set(event.id, event.card.content)
          } else if (event._tag === "TextDelta") {
            text += event.text
          } else if (event._tag === "Failed") {
            failures.push(event.reason)
          }
        })
      )
    ).pipe(Effect.provide(layer))
    const total = (yield* Clock.currentTimeMillis) - started
    console.log(`${locale}: ${String(suggested.size)} suggestions`)
    console.log(`  first card after ${firstCard === undefined ? "never" : `${String(firstCard)} ms`}`)
    console.log(`  whole turn ${String(total)} ms, ${String(text.length)} characters of text around the cards`)
    for (const content of suggested.values()) {
      console.log(described(content))
    }
    if (failures.length > 0) {
      console.log(`  failed: ${failures.join(", ")}`)
      process.exitCode = 1
    }
  })

const program = Effect.forEach(questions, ([locale, message]) => check(locale, message), {
  concurrency: 1,
  discard: true
})

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
