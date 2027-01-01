import { ChatThreadId, type Locale } from "@refood/domain"
import { saveSuggestionTool } from "@refood/mcp-server"
import { Duration, Effect, Layer, Logger, Option, Stream } from "effect"
import type { LanguageModel } from "effect/ai"
import { randomUUID } from "node:crypto"
import { AgentRuntime } from "../../src/index.ts"
import { fakeKitchen, owner, world, type World } from "../fakes.ts"

// Asks the real chef for dinners and breakfasts over an empty kitchen, and prints the names it gave
// each dish for its photo, for a person to judge. The model is the caller's.

export const requests: readonly { readonly locale: Locale; readonly message: string }[] = [
  { locale: "en", message: "Suggest one dinner with turkey mince." },
  { locale: "en", message: "Suggest one crispy cod dinner for the air fryer." },
  { locale: "en", message: "Suggest one high-protein breakfast I can make the night before." },
  { locale: "en", message: "Suggest one burger for dinner that is not beef." },
  { locale: "en", message: "Suggest one salmon dinner with a glaze." },
  { locale: "en", message: "Suggest one vegetarian curry." },
  { locale: "en", message: "Suggest one cottage cheese breakfast without an oven." },
  { locale: "en", message: "Suggest one quick pasta dinner with tuna." },
  { locale: "en", message: "Suggest one sheet pan chicken dinner." },
  { locale: "en", message: "Suggest one savoury breakfast with eggs." },
  { locale: "uk", message: "Запропонуй одну вечерю з гречкою." },
  { locale: "uk", message: "Запропонуй один сніданок з вівсянкою." },
  { locale: "uk", message: "Запропонуй одну вечерю з курячим стегном." },
  { locale: "uk", message: "Запропонуй один солодкий сніданок із сиром." },
  { locale: "uk", message: "Запропонуй одну вечерю з білою рибою." },
  { locale: "uk", message: "Запропонуй одну страву зі свинини на вечерю." },
  { locale: "uk", message: "Запропонуй одну вегетаріанську вечерю з нутом." },
  { locale: "uk", message: "Запропонуй один сніданок з яйцями та овочами." },
  { locale: "uk", message: "Запропонуй одну традиційну українську вечерю." },
  { locale: "uk", message: "Запропонуй один теплий салат на вечерю." }
]

/** The names of every dish one request got a photo looked up for, or why there is none. */
const ask = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  request: (typeof requests)[number],
  patience: Duration.Duration
) =>
  Effect.gen(function* () {
    const looked: NonNullable<World["looked"]> = []
    const { layer } = world({
      model: { layer: Layer.succeedContext(yield* Layer.build(model)), asked: [] },
      mcp: fakeKitchen({ definitions: [saveSuggestionTool({ save: () => Effect.die("unused") })] }).layer,
      looked
    })
    const answered = yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runDrain(runtime.run({ viewer: owner, threadId: ChatThreadId.make(randomUUID()), ...request }))
    ).pipe(Effect.provide(layer), Effect.timeoutOption(patience))
    const dishes = looked.flatMap(({ dish }) => [
      `  ${dish.title}`,
      `    exact:   ${dish.en ?? "(none)"}`,
      `    plainer: ${dish.plainer?.join("; ") ?? "(none)"}`
    ])
    const none = Option.isNone(answered) ? "  gave up" : "  no dish suggested"
    return [`[${request.locale}] ${request.message}`, ...(dishes.length > 0 ? dishes : [none])].join("\n")
  }).pipe(Effect.scoped)

/** Every request, several at a time, each printed as it ends. */
export const evaluateNames = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly print: (line: string) => void
  }
) =>
  Effect.forEach(
    requests,
    (request) =>
      Effect.tap(ask(model, request, options.patience), (lines) =>
        Effect.sync(() => {
          options.print(lines)
        })
      ),
    { concurrency: options.concurrency, discard: true }
  ).pipe(
    // The chef's own log lines would bury the names.
    Effect.provide(Logger.layer([]))
  )
