import { ChatCard, ChatCardId, ChatMessage, type Locale, ToolCard } from "@refood/domain"
import { saveSuggestionTool } from "@refood/mcp-server"
import { DateTime, type Duration, Effect, type Layer, Option } from "effect"
import type { LanguageModel } from "effect/ai"
import { readSuggestion } from "../../src/index.ts"
import type { ChefEngineSettings, ClaudeCode } from "../../src/index.ts"
import { fakeKitchen, fakeThreads } from "../fakes.ts"
import { type Measured, measure } from "./chefEvaluation.ts"
import { omelette } from "./recipes.ts"

// Corrections of dishes the chef suggested in the turn before, in English and Ukrainian: which of
// the earlier cards each new suggestion names as replaced (#175).

const at = DateTime.makeUnsafe("2027-01-01T12:00:00Z")

/** The three dishes of the reply before, by title in each language. */
const earlierTitles: Readonly<Record<Locale, readonly string[]>> = {
  en: ["Chicken soup", "Greek salad", "Beef stew"],
  uk: ["Курячий суп", "Грецький салат", "Тушкована яловичина"]
}

export interface Correction {
  readonly locale: Locale
  readonly message: string
  /** The earlier dishes the Member meant, by position. */
  readonly meant: readonly number[]
}

export const corrections: readonly Correction[] = [
  { locale: "en", message: "Swap the chicken soup for something with fish.", meant: [0] },
  { locale: "en", message: "Change the salad: no feta, please.", meant: [1] },
  { locale: "en", message: "Drop the soup and the stew, and give me one pasta instead.", meant: [0, 2] },
  { locale: "en", message: "Make the stew quicker, under 40 minutes.", meant: [2] },
  { locale: "en", message: "Replace all three with vegetarian dishes.", meant: [0, 1, 2] },
  { locale: "uk", message: "Заміни курячий суп на щось із рибою.", meant: [0] },
  { locale: "uk", message: "Зміни салат: без фети.", meant: [1] },
  { locale: "uk", message: "Прибери суп і яловичину, а натомість дай одну пасту.", meant: [0, 2] },
  { locale: "uk", message: "Зроби яловичину швидшою, до 40 хвилин.", meant: [2] },
  { locale: "uk", message: "Заміни всі три на вегетаріанські страви.", meant: [0, 1, 2] }
]

const cardIds = [
  "a0000000-0000-4000-8000-000000000001",
  "a0000000-0000-4000-8000-000000000002",
  "a0000000-0000-4000-8000-000000000003"
].map((id) => ChatCardId.make(id))

/** A chat where the chef has just suggested three dishes in `locale`. */
export const suggestedThread = (locale: Locale) => {
  const titles = earlierTitles[locale]
  const cards = titles.flatMap((title, index) => {
    const read = readSuggestion({ ...omelette(title), locale })
    const id = cardIds[index]
    return read._tag === "Failure" || id === undefined
      ? []
      : [
          ChatCard.make({
            id,
            card: ToolCard.cases.Suggestion.make({
              content: read.success,
              photo: Option.none(),
              savedAs: Option.none()
            })
          })
        ]
  })
  return fakeThreads([
    ChatMessage.make({
      author: "member",
      text: locale === "uk" ? "Запропонуй три вечері." : "Suggest three dinners.",
      at,
      holdsImported: false,
      cards: []
    }),
    ChatMessage.make({
      author: "agent",
      text: locale === "uk" ? "Ось три ідеї." : "Here are three ideas.",
      at,
      holdsImported: false,
      cards
    })
  ])
}

/** The earlier titles a turn's new dishes replaced, in the order they came. */
export const replacedTitles = (locale: Locale, measured: Measured): readonly string[] => {
  const titles = earlierTitles[locale]
  return [
    ...new Set(
      measured.replaces.flatMap((ids) =>
        ids.flatMap((id) => {
          const title = titles[cardIds.findIndex((known) => known === id)]
          return title === undefined ? [] : [title]
        })
      )
    )
  ]
}

/** Each correction `runs` times, printing what was replaced against what the Member meant. */
export const evaluateReplacements = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly runs: number
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly chef?: Layer.Layer<ChefEngineSettings | ClaudeCode>
    readonly print: (line: string) => void
  }
) =>
  Effect.gen(function* () {
    const mcp = fakeKitchen({
      definitions: [saveSuggestionTool({ save: () => Effect.die("unused") })]
    }).layer
    const asked = Array.from({ length: options.runs }, () => corrections).flat()
    const results = yield* Effect.forEach(
      asked,
      (correction) =>
        Effect.map(
          measure(model, correction, options.patience, mcp, suggestedThread(correction.locale), options.chef),
          (measured) => {
            const replaced = replacedTitles(correction.locale, measured)
            const meant = correction.meant.flatMap((index) => earlierTitles[correction.locale][index] ?? [])
            const right = replaced.length === meant.length && meant.every((title) => replaced.includes(title))
            options.print(
              `[${correction.locale}] ${correction.message}\n  ${measured.outcome}; new: ${measured.dishes.join(", ") || "none"}; replaced: ${replaced.join(", ") || "none"}; meant: ${meant.join(", ")}${right ? "" : " (differs)"}`
            )
            return right
          }
        ),
      { concurrency: options.concurrency }
    )
    options.print(
      `replaced what was meant in ${String(results.filter(Boolean).length)} of ${String(results.length)} corrections`
    )
    return results
  })
