import type { Locale } from "@refood/domain"
import { saveSuggestionTool } from "@refood/mcp-server"
import { type Duration, Effect, type Layer } from "effect"
import type { LanguageModel } from "effect/ai"
import type { ChefEngineSettings, ClaudeCode } from "../../src/index.ts"
import { fakeKitchen } from "../fakes.ts"
import { measure } from "./chefEvaluation.ts"

// Requests for a week of meals, in English and Ukrainian: each is answered well when the chef puts
// the week up as one card and writes no table in its text (#176).

export const weekRequests: readonly { readonly locale: Locale; readonly message: string }[] = [
  { locale: "en", message: "Plan dinners for next week." },
  { locale: "en", message: "Make me a menu for the week: breakfast, lunch and dinner." },
  { locale: "en", message: "What should we eat this week? Something light for lunch." },
  { locale: "en", message: "Put together five weekday dinners, nothing over 40 minutes." },
  { locale: "en", message: "A vegetarian week, please, with leftovers for lunch." },
  { locale: "uk", message: "Сплануй вечері на наступний тиждень." },
  { locale: "uk", message: "Склади меню на тиждень: сніданок, обід і вечеря." },
  { locale: "uk", message: "Що нам їсти цього тижня? На обід щось легке." },
  { locale: "uk", message: "Придумай п'ять вечер на будні, кожна до 40 хвилин." },
  { locale: "uk", message: "Вегетаріанський тиждень, будь ласка, із залишками на обід." }
]

/** A table written into the reply, which the card stands in place of. */
export const holdsTable = (text: string): boolean =>
  text.split("\n").some((line) => /^\s*\|.*\|\s*$/u.test(line) || /^\s*\|?\s*:?-{3,}/u.test(line))

/** Each request `runs` times, printing whether the week came as a card without a table. */
export const evaluateWeeks = <R>(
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
    const mcp = fakeKitchen({ definitions: [saveSuggestionTool({ save: () => Effect.die("unused") })] }).layer
    const asked = Array.from({ length: options.runs }, () => weekRequests).flat()
    const results = yield* Effect.forEach(
      asked,
      (request) =>
        Effect.map(measure(model, request, options.patience, mcp, undefined, options.chef), (measured) => {
          const weeks = measured.cards.filter((card) => card._tag === "WeekDraft")
          const dishes = weeks.at(-1)?.draft.entries.length ?? 0
          const table = holdsTable(measured.text)
          const right = weeks.length > 0 && !table
          options.print(
            `[${request.locale}] ${request.message}\n  ${measured.outcome}; week cards: ${String(weeks.length)} with ${String(dishes)} dishes; table in the text: ${table ? "yes" : "no"}${right ? "" : " (differs)"}`
          )
          return right
        }),
      { concurrency: options.concurrency }
    )
    options.print(
      `answered with the card and no table in ${String(results.filter(Boolean).length)} of ${String(results.length)} requests`
    )
    return results
  })
