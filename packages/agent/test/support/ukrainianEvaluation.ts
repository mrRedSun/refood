import type { IsoDate } from "@refood/domain"
import { Duration, Effect, Layer } from "effect"
import type { LanguageModel } from "effect/ai"
import type { ChefEngineSettings, ClaudeCode } from "../../src/index.ts"
import { frequentSlips, mixesScripts, repairDays } from "../../src/Ukrainian.ts"
import { measure } from "./chefEvaluation.ts"

// Asks the chef 20 things in Ukrainian and counts the slips a program can see. The replies are
// printed too, for what only a reader can judge.

export const ukrainianRequests: readonly string[] = [
  "Запропонуй одну страву з яєць.",
  "Запропонуй три вечері з рибою.",
  "Що приготувати за 30 хвилин?",
  "Як зварити борщ?",
  "Скільки гречки взяти на чотирьох і як її зварити?",
  "Порадь, що зробити з кисломолочного сиру на сніданок.",
  "Чим замінити вершки в соусі?",
  "Склади меню вечерь на п'ять днів, з датами.",
  "Які страви приготувати наперед на тиждень?",
  "Скільки зберігається запечена курка в холодильнику?",
  "Порадь щось із нуту.",
  "Я хочу вегетаріанську вечерю. Що порадиш?",
  "Допоможи мені: у мене залишилася варена картопля.",
  "Як правильно смажити деруни, щоб не розвалювалися?",
  "Що взяти з собою на роботу на обід?",
  "Запропонуй десерт без духовки.",
  "Ти можеш порадити швидкий суп?",
  "Який день тижня буде наступної суботи і що на нього приготувати?",
  "Дякую, а ти вмієш пекти хліб?",
  "Я купив забагато кабачків. Що з ними робити?"
]

const words = /[\p{L}\p{M}'’ʼ]+/gu
const latin = /^\p{Script=Latin}{3,}$/u
const informal = /^(?:ти|тебе|тобі|тобою|твій|твоя|твоє|твої|твоїх|твоїм)$/u
const formal = /^(?:ви|вас|вам|вами|ваш|ваша|ваше|ваші|вашу|ваших|вашим)$/u
/** The chef, or the Member, spoken of as a man or a woman. */
const gendered =
  /(?<!\p{L})(?:(?:я|ти) (?:\p{L}+ )?\p{L}+(?:в|ла|вся|лася)|радий|рада|додав|додала|зробив|зробила|оновив|оновила|підібрав|підібрала|зберіг|зберегла)(?!\p{L})/giu

export const slipKinds = ["mixed script", "Latin word", "ти and ви", "gendered", "frequent slip", "wrong date"] as const
export type Slips = Readonly<Record<(typeof slipKinds)[number], readonly string[]>>

/** The slips in one reply, each as the words it was found in. */
export const slipsIn = (reply: string, today: IsoDate): Slips => {
  const found: readonly string[] = reply.match(words) ?? []
  const lower = found.map((word) => word.toLowerCase())
  const never = new Set(frequentSlips.flatMap((slip) => slip.never).filter((word) => !word.includes(" ")))
  const phrases = frequentSlips.flatMap((slip) => slip.never).filter((word) => word.includes(" "))
  const both = lower.some((word) => informal.test(word)) && lower.some((word) => formal.test(word))
  return {
    "mixed script": found.filter(mixesScripts),
    // Brands and units count here too: the list is for a reader to go through.
    "Latin word": found.filter((word) => latin.test(word)),
    "ти and ви": both ? lower.filter((word) => informal.test(word)) : [],
    gendered: reply.match(gendered) ?? [],
    "frequent slip": [
      ...lower.filter((word) => never.has(word)),
      ...phrases.filter((phrase) => reply.toLowerCase().includes(phrase))
    ],
    "wrong date": repairDays(reply, today) === reply ? [] : [reply]
  }
}

export const evaluateUkrainian = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly chef?: Layer.Layer<ChefEngineSettings | ClaudeCode>
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly today: IsoDate
    readonly print: (line: string) => void
  }
) =>
  Effect.gen(function* () {
    const checked = yield* Effect.forEach(
      ukrainianRequests,
      (message) =>
        Effect.map(
          measure(model, { locale: "uk", message }, options.patience, undefined, undefined, options.chef),
          (measured) => {
            const reply = [...measured.dishes, measured.text].join("\n")
            const slips = slipsIn(reply, options.today)
            options.print(
              [
                `> ${message} (${measured.outcome})`,
                reply,
                ...slipKinds.flatMap((kind) =>
                  kind === "wrong date" || slips[kind].length === 0 ? [] : [`  ${kind}: ${slips[kind].join(", ")}`]
                )
              ].join("\n")
            )
            return { outcome: measured.outcome, slips }
          }
        ),
      { concurrency: options.concurrency }
    )
    for (const kind of slipKinds) {
      const replies = checked.filter(({ slips }) => slips[kind].length > 0).length
      options.print(`${kind}: ${String(replies)} of ${String(checked.length)} replies`)
    }
    options.print(`answered: ${String(checked.filter(({ outcome }) => outcome === "done").length)}`)
  })
