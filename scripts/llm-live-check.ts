/**
 * Opt-in check of the model provider: that the endpoint accepts refood's headers and answers text,
 * image and video input. It is not part of `pnpm check`, and it spends a little of the allowance.
 *
 * Run with your own key, kept out of the shell history, and optionally a short MP4 clip:
 *
 *   read -rs REFOOD_LLM_API_KEY && export REFOOD_LLM_API_KEY && pnpm llm:live [clip.mp4]
 *
 * It exits with status 1 when any call fails.
 */
import { readFileSync } from "node:fs"
import { Effect, Layer } from "effect"
import { LanguageModel, type Prompt } from "effect/ai"
import { FetchHttpClient } from "effect/http"
import { layerFromEnv, ProviderSession, sessionOfThread } from "../packages/agent/src/index.ts"

/** A 16 by 16 red square. */
const redSquare =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP4z8BAEiJN9aiGUQ1DSgMAR/n/AeMXNtsAAAAASUVORK5CYII="

const clipPath = process.argv[2]

const questions: readonly (readonly [string, readonly Prompt.UserMessagePartEncoded[]])[] = [
  ["text", [{ type: "text", text: "Відповідай одним словом: якого кольору сметана?" }]],
  [
    "image",
    [
      { type: "text", text: "What colour is this square? One word." },
      { type: "file", mediaType: "image/png", data: redSquare }
    ]
  ],
  ...(clipPath === undefined
    ? []
    : ([
        [
          "video",
          [
            { type: "text", text: "Describe this clip in one sentence." },
            { type: "file", mediaType: "video/mp4", data: new Uint8Array(readFileSync(clipPath)) }
          ]
        ]
      ] as const))
]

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
}).pipe(
  Effect.provideService(ProviderSession, sessionOfThread("live-check")),
  Effect.provide(layerFromEnv.pipe(Layer.provide(FetchHttpClient.layer)))
)

process.exitCode = await Effect.runPromise(program)
