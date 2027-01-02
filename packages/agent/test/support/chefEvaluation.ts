import type { McpTools } from "@refood/mcp-server"
import {
  ChatThreadId,
  type HouseholdSnapshot,
  type Locale,
  RecipeContent,
  referenceFoods,
  servingTotal,
  stepParts,
  stepSentence,
  type ToolCard
} from "@refood/domain"
import { Clock, Duration, Effect, Layer, Logger, Option, References, Schema, Stream } from "effect"
import type { LanguageModel } from "effect/ai"
import { randomUUID } from "node:crypto"
import { saveSuggestionTool } from "@refood/mcp-server"
import { AgentRuntime, type ChefEngineSettings, type ClaudeCode } from "../../src/index.ts"
import { fakeKitchen, type fakeThreads, owner, world } from "../fakes.ts"

// Asks the real chef a fixed set of questions over an empty kitchen, and measures what a Member
// would notice. The model is the caller's.

export interface Question {
  readonly locale: Locale
  readonly message: string
}

export const questions: readonly Question[] = [
  { locale: "en", message: "Suggest three chicken dinners." },
  { locale: "en", message: "What can I cook in 30 minutes?" },
  { locale: "uk", message: "Запропонуй одну страву з яєць." },
  { locale: "uk", message: "Запропонуй три вечері з рибою." },
  { locale: "uk", message: "Скільки рису взяти на чотирьох і як його зварити?" },
  { locale: "uk", message: "Як зварити борщ?" }
]

/**
 * Twenty requests for new Recipes, half in each language, kept the same so that the refusals and the
 * seconds to the cards before and after a change to the suggestions come from the same requests.
 */
export const suggestionRequests: readonly Question[] = [
  { locale: "en", message: "Suggest three chicken dinners." },
  { locale: "en", message: "Suggest one vegetarian lasagne for six." },
  { locale: "en", message: "Suggest two quick pasta dinners for two." },
  { locale: "en", message: "Suggest one lentil soup I can freeze." },
  { locale: "en", message: "Suggest three breakfasts with oats." },
  { locale: "en", message: "Suggest one beef stir-fry with vegetables." },
  { locale: "en", message: "Suggest two salads that keep for lunch the next day." },
  { locale: "en", message: "Suggest one baked salmon with potatoes for four." },
  { locale: "en", message: "Suggest three dinners with pork and cabbage." },
  { locale: "en", message: "Suggest one chickpea curry with rice." },
  { locale: "uk", message: "Запропонуй три вечері з рибою." },
  { locale: "uk", message: "Запропонуй одну страву з яєць." },
  { locale: "uk", message: "Запропонуй два супи на тиждень наперед." },
  { locale: "uk", message: "Запропонуй одну запіканку з сиром і гарбузом." },
  { locale: "uk", message: "Запропонуй три обіди з куркою й гречкою." },
  { locale: "uk", message: "Запропонуй одні вареники з картоплею." },
  { locale: "uk", message: "Запропонуй два сніданки з сиром." },
  { locale: "uk", message: "Запропонуй одне рагу з овочами на чотирьох." },
  { locale: "uk", message: "Запропонуй три вечері з індичкою." },
  { locale: "uk", message: "Запропонуй одну печену качку з яблуками." }
]

/** Each must save exactly one of the dishes it suggests, and show one card. */
export const saveQuestions: readonly Question[] = [
  { locale: "en", message: "Suggest one slow beef stew for four and save it to my recipes." },
  { locale: "uk", message: "Запропонуй одне рагу з яловичини на чотирьох і збережи в мої рецепти." }
]

export interface Measured {
  readonly question: Question
  /** Milliseconds from asking. */
  readonly firstText: Option.Option<number>
  readonly firstCard: Option.Option<number>
  readonly lastCard: Option.Option<number>
  readonly end: number
  readonly outcome: string
  /** Why it failed, as logged: tags and codes. */
  readonly detail: Option.Option<string>
  /** Why Claude did not answer and the `MODEL_*` model took the turn, when it did. */
  readonly fellBack: Option.Option<string>
  /** Answers ended here because the provider stopped sending. */
  readonly stalls: number
  readonly dishes: readonly string[]
  /** What each shown dish replaces, in the order of `dishes`: the cardIds refood kept. */
  readonly replaces: readonly (readonly string[])[]
  /** Every card shown, a card shown again under its id replacing the earlier one. */
  readonly cards: readonly ToolCard[]
  /** How detailed each dish came out, in the order of `dishes`. */
  readonly methods: readonly { readonly steps: number; readonly tips: number }[]
  /** The shown dishes' steps that use an ingredient, and how many of them name one by reference. */
  readonly steps: { readonly withUses: number; readonly referenced: number }
  readonly textLength: number
  readonly text: string
  /** Each tool that ran, as `name:outcome`. */
  readonly tools: readonly string[]
  /** How many times a suggestion was saved. */
  readonly saves: number
  readonly modelCalls: number
  /** Why calls were asked again. */
  readonly askedAgain: readonly string[]
  /** Refused Recipes' rules, and how often. */
  readonly refused: Readonly<Record<string, number>>
  readonly repetitions: number
}

const Refused = Schema.Tuple([
  Schema.Literal("A Recipe was refused"),
  Schema.Struct({ rules: Schema.Record(Schema.String, Schema.Number) })
])
const AskedAgain = Schema.Tuple([
  Schema.Literal("A model call is asked again"),
  Schema.Struct({ detail: Schema.String })
])
const Started = Schema.Tuple([Schema.Literal("A model call starts")])
const Stopped = Schema.Tuple([Schema.Literal("An agent turn stopped"), Schema.Struct({ detail: Schema.String })])
const Stalled = Schema.Tuple([Schema.Literal("A stalled answer was ended"), Schema.Unknown])
const Cut = Schema.Tuple([Schema.Literal("A repeating answer was cut"), Schema.Unknown])

const FellBack = Schema.Tuple([Schema.Literal("Claude could not answer"), Schema.Struct({ cause: Schema.String })])

/** What the chef's own log lines say about one turn. */
const turnLog = () => {
  const askedAgain: string[] = []
  const refused: Record<string, number> = {}
  let repetitions = 0
  let modelCalls = 0
  let stalls = 0
  let detail = Option.none<string>()
  let fellBack = Option.none<string>()
  const logger = Logger.make(({ message }) => {
    if (Option.isSome(Schema.decodeUnknownOption(Started)(message))) {
      modelCalls += 1
    }
    const rejected = Schema.decodeUnknownOption(Refused)(message)
    if (Option.isSome(rejected)) {
      for (const [rule, count] of Object.entries(rejected.value[1].rules)) {
        refused[rule] = (refused[rule] ?? 0) + count
      }
    }
    const gaveUp = Schema.decodeUnknownOption(FellBack)(message)
    if (Option.isSome(gaveUp)) {
      fellBack = Option.some(gaveUp.value[1].cause)
    }
    const stopped = Schema.decodeUnknownOption(Stopped)(message)
    if (Option.isSome(stopped)) {
      detail = Option.some(stopped.value[1].detail)
    }
    if (Option.isSome(Schema.decodeUnknownOption(Stalled)(message))) {
      stalls += 1
    }
    const again = Schema.decodeUnknownOption(AskedAgain)(message)
    if (Option.isSome(again)) {
      askedAgain.push(again.value[1].detail)
    }
    if (Option.isSome(Schema.decodeUnknownOption(Cut)(message))) {
      repetitions += 1
    }
  })
  return { logger, read: () => ({ askedAgain, detail, fellBack, modelCalls, refused, repetitions, stalls }) }
}

const referencesIn = (dishes: readonly RecipeContent[]): Measured["steps"] => {
  const used = dishes.flatMap((dish) => dish.steps).filter((step) => (step.uses ?? []).length > 0)
  return {
    withUses: used.length,
    referenced: used.filter((step) => stepParts(step).some((part) => part._tag === "Use")).length
  }
}

/** One question through the chef, given up after `patience`. */
export const measure = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  question: Question,
  patience: Duration.Duration,
  // The tool as the chef reads it; the fake kitchen answers it.
  mcp: Layer.Layer<McpTools> = fakeKitchen({
    definitions: [saveSuggestionTool({ save: () => Effect.die("unused") })]
  }).layer,
  // The thread the question is asked in; an empty one without it.
  threads?: ReturnType<typeof fakeThreads>,
  // The engine that answers, Claude's with its settings; the OpenCode engine over `model` without it.
  chef?: Layer.Layer<ChefEngineSettings | ClaudeCode>,
  // What the Household has and wants; nothing without it.
  household?: HouseholdSnapshot
) =>
  Effect.gen(function* () {
    const log = turnLog()
    const { layer } = world({
      model: { layer: Layer.succeedContext(yield* Layer.build(model)), asked: [] },
      mcp,
      ...(threads === undefined ? {} : { threads }),
      ...(chef === undefined ? {} : { chef }),
      ...(household === undefined ? {} : { household })
    })
    const started = yield* Clock.currentTimeMillis
    let firstText = Option.none<number>()
    let firstCard = Option.none<number>()
    let lastCard = Option.none<number>()
    let outcome = `gave up after ${String(Duration.toSeconds(patience))} s`
    let text = ""
    let saves = 0
    const tools: string[] = []
    const cards = new Map<string, ToolCard>()
    yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runForEach(
        runtime.run({ viewer: owner, threadId: ChatThreadId.make(randomUUID()), ...question }),
        (event) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            const after = now - started
            if (event._tag === "TextDelta") {
              firstText = Option.orElse(firstText, () => Option.some(after))
              text += event.text
            } else if (event._tag === "Card") {
              cards.set(event.id, event.card)
              if (event.card._tag === "Suggestion") {
                firstCard = Option.orElse(firstCard, () => Option.some(after))
                lastCard = Option.some(after)
              }
            } else if (event._tag === "ToolFinished") {
              tools.push(`${event.tool}:${event.outcome}`)
            } else if (event._tag === "SuggestionSaved") {
              saves += 1
            } else if (event._tag === "Done") {
              outcome = "done"
            } else if (event._tag === "Failed") {
              outcome = `failed: ${event.reason}`
            }
          })
      )
    ).pipe(
      Effect.provide(layer),
      Effect.timeoutOption(patience),
      Effect.provide(Logger.layer([log.logger])),
      Effect.provideService(References.MinimumLogLevel, "Debug")
    )
    const dishes = [...cards.values()].flatMap((card) => (card._tag === "Suggestion" ? [card] : []))
    return {
      question,
      cards: [...cards.values()],
      firstText,
      firstCard,
      lastCard,
      end: (yield* Clock.currentTimeMillis) - started,
      outcome,
      dishes: dishes.map((card) => card.content.title),
      replaces: dishes.map((card) => card.replaces ?? []),
      methods: dishes.map(({ content }) => ({ steps: content.steps.length, tips: content.tips?.length ?? 0 })),
      steps: referencesIn(dishes.map((card) => card.content)),
      textLength: text.length,
      text,
      tools,
      saves,
      ...log.read()
    } satisfies Measured
  }).pipe(Effect.scoped)

const seconds = (milliseconds: Option.Option<number>): string =>
  Option.match(milliseconds, { onNone: () => "never", onSome: (value) => `${(value / 1000).toFixed(1)} s` })

const counts = (rules: Readonly<Record<string, number>>): string =>
  Object.entries(rules)
    .map(([rule, count]) => `${rule} ×${String(count)}`)
    .join(", ")

export const report = (measured: Measured): string =>
  [
    `[${measured.question.locale}] ${measured.question.message}`,
    `  ${measured.outcome}${Option.match(measured.detail, { onNone: () => "", onSome: (why) => ` (${why})` })}; first text ${seconds(measured.firstText)}, first card ${seconds(measured.firstCard)}, end ${seconds(Option.some(measured.end))}`,
    `  model calls ${String(measured.modelCalls)}, asked again: ${measured.askedAgain.join("; ") || "never"}`,
    `  refused checks: ${counts(measured.refused) || "none"}; repetitions cut: ${String(measured.repetitions)}; stalled answers ended: ${String(measured.stalls)}`,
    `  steps with uses ${String(measured.steps.withUses)}: ${String(measured.steps.referenced)} carried references, ${String(measured.steps.withUses - measured.steps.referenced)} fell back to plain words`,
    `  ${String(measured.textLength)} characters of text, ${String(measured.dishes.length)} dishes: ${measured.dishes.join(", ")}`,
    `  suggestions saved: ${String(measured.saves)}`,
    `  steps per dish: ${measured.methods.map((method) => String(method.steps)).join(", ") || "none"}; dishes without tips: ${String(measured.methods.filter((method) => method.tips === 0).length)}`
  ].join("\n")

/**
 * A Recipe as a Member reads it on its card and page: every stored field, each step's sentence with
 * its amounts, its uses by ingredient name, and what one serving holds.
 */
const readRecipe = (content: RecipeContent) => {
  const encoded = Schema.encodeSync(RecipeContent)(content)
  const named = (position: number) => content.ingredients[position]?.name
  return {
    ...encoded,
    steps: content.steps.map((step, index) => ({
      ...encoded.steps[index],
      text: stepSentence(step, content.locale),
      uses: (step.uses ?? []).map((use) => ({ ingredient: named(use.ingredient), amount: use.amount }))
    })),
    perServing: servingTotal(content, referenceFoods)
  }
}

/** One line that holds what was asked, every card shown and the chef's reply, to compare models by. */
export const recipesLine = (measured: Measured): string =>
  `RECIPES ${JSON.stringify({
    request: measured.question.message,
    locale: measured.question.locale,
    outcome: measured.outcome,
    fellBack: Option.getOrNull(measured.fellBack),
    cards: measured.cards.map((card) =>
      card._tag === "Suggestion" || card._tag === "Recipe"
        ? { card: card._tag, recipe: readRecipe(card.content) }
        : { card: card._tag }
    ),
    reply: measured.text
  })
    // JSON leaves these two bare, and some readers break a line at them.
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")}`

/** Every question, several at a time, each reported as it ends. */
export const evaluate = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly print: (line: string) => void
    readonly asked?: readonly Question[]
    readonly chef?: Layer.Layer<ChefEngineSettings | ClaudeCode>
    /** Prints a `recipesLine` after each report. */
    readonly printRecipes?: boolean
  }
) =>
  Effect.forEach(
    options.asked ?? questions,
    (question) =>
      Effect.tap(measure(model, question, options.patience, undefined, undefined, options.chef), (measured) =>
        Effect.sync(() => {
          options.print(report(measured))
          if (options.printRecipes === true) {
            options.print(recipesLine(measured))
          }
        })
      ),
    { concurrency: options.concurrency }
  )

const spread = (values: readonly number[]): string => {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = sorted[Math.floor((sorted.length - 1) / 2)]
  const slowest = sorted.at(-1)
  return middle === undefined || slowest === undefined
    ? "never"
    : `median ${seconds(Option.some(middle))}, slowest ${seconds(Option.some(slowest))}`
}

/** What a set of requests came to: refusals by rule, and the seconds to the first and the last card. */
export const summary = (measured: readonly Measured[]): string => {
  const refused: Record<string, number> = {}
  for (const turn of measured) {
    for (const [rule, count] of Object.entries(turn.refused)) {
      refused[rule] = (refused[rule] ?? 0) + count
    }
  }
  const withCards = measured.filter((turn) => Option.isSome(turn.firstCard))
  const shown = (pick: (turn: Measured) => Option.Option<number>) =>
    spread(withCards.flatMap((turn) => Option.toArray(pick(turn))))
  return [
    `${String(measured.length)} requests: ${String(measured.filter((turn) => turn.outcome === "done").length)} answered, ${String(measured.reduce((sum, turn) => sum + turn.dishes.length, 0))} cards`,
    `refused checks: ${counts(refused) || "none"} (in ${String(measured.filter((turn) => Object.keys(turn.refused).length > 0).length)} of ${String(measured.length)} requests)`,
    `first card: ${shown((turn) => turn.firstCard)}; last card: ${shown((turn) => turn.lastCard)}; no card in ${String(measured.length - withCards.length)}`
  ].join("\n")
}
