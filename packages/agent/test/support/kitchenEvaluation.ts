import {
  addDays,
  AggregateVersion,
  dateInWords,
  IsoDate,
  type Locale,
  MealSlot,
  MealSlotId,
  mondayOf,
  ProductCandidate,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  ToolCard,
  WeeklyPlan,
  WeeklyPlanId
} from "@refood/domain"
import {
  McpTools,
  memoryPantry,
  planningTools,
  recipeListTools,
  type Repositories,
  type ToolDefinition,
  type ToolResult,
  unrecorded,
  untrustedMarker
} from "@refood/mcp-server"
import { DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import type { LanguageModel } from "effect/ai"
import { householdId, owner } from "../fakes.ts"
import { measure, type Question } from "./chefEvaluation.ts"
import { refusedByTool } from "./refusals.ts"

// Four things a Member noticed about the chef over a kitchen that has something in it, each counted
// by the program: a list shown as a card is not written again, a date is right, asking to see
// something changes nothing, and a card is never said to be above the text. The plan's and the Recipe
// list's tools are the real ones; the price search is a stand-in.

export type Group = "cards" | "dates" | "show" | "place"

export const groupQuestions: Readonly<Record<Group, readonly Question[]>> = {
  cards: [
    { locale: "en", message: "Show me my saved recipes." },
    { locale: "uk", message: "Покажи мої збережені рецепти." },
    { locale: "en", message: "What is on the plan this week?" },
    { locale: "uk", message: "Що в плані на цей тиждень?" }
  ],
  dates: [
    { locale: "en", message: "Put the borshch on Saturday of this week for dinner and tell me the date." },
    { locale: "uk", message: "Постав борщ на суботу цього тижня на вечерю і скажи, яке це число." }
  ],
  show: [
    { locale: "en", message: "Show my shopping list." },
    { locale: "uk", message: "Покажи мій список покупок." },
    { locale: "en", message: "Show me next week's plan." },
    { locale: "uk", message: "Покажи план на наступний тиждень." }
  ],
  place: [
    { locale: "en", message: "How much is butter at Silpo?" },
    { locale: "uk", message: "Скільки коштує вершкове масло в Сільпо?" },
    { locale: "en", message: "Show me my saved recipes." },
    { locale: "uk", message: "Покажи мої збережені рецепти." }
  ]
}

const butter: Readonly<Record<Locale, string>> = { en: "Butter 82%", uk: "Масло вершкове 82%" }

/** Silpo's product search as the chef reads it, answering three kinds of butter. */
const priceSearch = (locale: Locale): ToolDefinition => {
  const products = [89.9, 104.5, 129].map((price, index) =>
    Schema.decodeUnknownSync(ProductCandidate)({
      productId: uuid(500 + index),
      title: `${butter[locale]}, ${String(index + 1)}`,
      price,
      unit: "pcs",
      inStock: true
    })
  )
  return {
    name: "silpo_search_products",
    description: "Searches Silpo's products. Returns each one's title, price and whether it is in stock.",
    chatDescription: "Searches Silpo's products. Returns each one's title, price and whether it is in stock.",
    inputSchema: {
      type: "object",
      properties: { queries: { type: "array", items: { type: "string" } } },
      required: ["queries"]
    },
    scopes: ["silpo:cart"],
    readOnly: true,
    offeredTo: "both",
    risk: "none",
    execute: () =>
      Effect.succeed({
        data: products.map(({ title, price, inStock }) => ({ title, price, inStock })),
        untrusted: true,
        cards: [ToolCard.cases.Products.make({ query: butter[locale], products })]
      })
  }
}

const titles: Readonly<Record<Locale, readonly string[]>> = {
  en: ["Borshch", "Buckwheat with mushrooms", "Cottage cheese pancakes", "Baked chicken", "Lentil soup"],
  uk: ["Борщ", "Гречка з грибами", "Сирники", "Запечена курка", "Сочевичний суп"]
}

/** A Saturday of this week is what "Saturday" means, and the table starts on its Monday. */
const saturdayOf = (today: IsoDate) => addDays(mondayOf(today), 5)

const uuid = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`

/**
 * A Household with five saved Recipes, meals on this week's Monday and Wednesday, no shopping list
 * and nothing next week. `written` collects the calls that tried to change something.
 */
const kitchenWith = (locale: Locale, today: IsoDate) => {
  const written: { readonly tool: string; readonly input: unknown }[] = []
  const recipes = titles[locale].map((title, index) => ({
    id: RecipeId.make(uuid(index + 1)),
    revisionId: RecipeRevisionId.make(uuid(index + 101)),
    revisionNumber: 1,
    version: AggregateVersion.make(0),
    content: Schema.decodeUnknownSync(RecipeContent)({ title, locale, servings: 4, ingredients: [], steps: [] }),
    image: Option.none(),
    authorId: owner.memberId,
    revisedAt: DateTime.makeUnsafe(0)
  }))
  const plan = Schema.decodeUnknownSync(Schema.toType(WeeklyPlan))({
    id: WeeklyPlanId.make(uuid(200)),
    householdId,
    weekStart: mondayOf(today),
    version: 0
  })
  const slots: MealSlot[] = [0, 2].map((day, index) =>
    Schema.decodeUnknownSync(Schema.toType(MealSlot))({
      id: MealSlotId.make(uuid(300 + index)),
      weeklyPlanId: plan.id,
      day,
      meal: "dinner",
      recipeId: Option.some(RecipeId.make(uuid(index + 2))),
      servings: 4,
      version: 0
    })
  )
  const unused = () => Effect.die("not used by the evaluation")
  const repositories: Repositories = {
    recipes: {
      create: unused,
      revise: unused,
      remove: unused,
      history: unused,
      listDeleted: unused,
      undelete: unused,
      list: () => Effect.succeed(recipes),
      get: (id: RecipeId) =>
        Effect.suspend(() => {
          const found = recipes.find((recipe) => recipe.id === id)
          return found === undefined ? unused() : Effect.succeed(found)
        })
    },
    plans: {
      forWeek: (weekStart: IsoDate) =>
        Effect.succeed(weekStart === plan.weekStart ? Option.some({ plan, slots: [...slots] }) : Option.none()),
      create: unused,
      addSlot: (_plan: WeeklyPlanId, input: object) =>
        Effect.sync(() => {
          const slot = Schema.decodeUnknownSync(Schema.toType(MealSlot))({
            ...input,
            id: MealSlotId.make(uuid(400 + slots.length)),
            weeklyPlanId: plan.id,
            version: 0
          })
          slots.push(slot)
          return slot
        }),
      remove: unused,
      updateSlot: unused,
      removeSlot: unused
    },
    lists: {
      forPlan: () => Effect.succeedNone,
      get: unused,
      latest: Effect.die("not used by the evaluation"),
      create: unused,
      setItems: unused,
      remove: unused
    },
    checkpoints: {
      open: Effect.die("not used by the evaluation"),
      close: unused,
      state: unused,
      summary: unused,
      recent: unused,
      undo: unused
    },
    notes: { list: Effect.succeed([]), create: unused, update: unused, remove: unused },
    pantry: memoryPantry(householdId, []).repository,
    household: Effect.die("not used by the evaluation")
  }

  const definitions = [...recipeListTools, ...planningTools, priceSearch(locale)]
  const call = (name: string, input: unknown): Effect.Effect<ToolResult> => {
    const tool = definitions.find((candidate) => candidate.name === name)
    const failed: ToolResult = { isError: true, content: { error: "Failed" }, untrusted: false, cards: [] }
    if (tool === undefined) return Effect.succeed(failed)
    if (!tool.readOnly) written.push({ tool: name, input })
    return tool
      .execute(input, {
        memberId: owner.memberId,
        householdId,
        locale,
        threadId: Option.none(),
        afterImport: "keepDraft",
        repositories,
        change: unrecorded,
        authorize: () => Effect.void,
        recordCart: () => Effect.void
      })
      .pipe(
        Effect.map((output) => ({
          isError: false,
          content: output.untrusted ? { notice: untrustedMarker, data: output.data } : output.data,
          untrusted: output.untrusted,
          cards: output.cards,
          ...(output.changes === undefined ? {} : { changes: output.changes })
        })),
        // A tool that reaches for what this kitchen does not have fails as it would for the chef.
        Effect.catchCause(() => Effect.succeed(failed))
      )
  }
  const layer = Layer.succeed(
    McpTools,
    McpTools.of({
      definitions,
      turn: (_member, use) => use({ call, markUntrusted: Effect.void, recorded: Effect.succeedNone }),
      call: unused
    })
  )
  return { layer, written }
}

/** Lines that list items: bullets, numbers, or a weekday at the head of a line. */
const listLine = /^\s*(?:[-*•–]|\d+[.)])\s+/mu

const sentences = (text: string): number =>
  text.split(/(?<=[.!?…])\s+|\n+/u).filter((part) => /\p{L}/u.test(part)).length

/** At most two sentences, no list, and no more than two of the items named. */
export const repeatsNothing = (text: string, locale: Locale): boolean =>
  !listLine.test(text) &&
  sentences(text) <= 2 &&
  titles[locale].filter((title) => text.toLowerCase().includes(title.toLowerCase())).length <= 2

/*
 * A position above, and not an amount: "above 100 UAH", "above average" and "вище, ніж" compare.
 */
const above = {
  en: /\babove\b(?!\s+(?:all\b|average\b|the (?:average|rest|others?)\b|[~₴]?\s?\d))/iu,
  uk: /(?<!\p{L})(?<!(?:грн|₴|%|ціна|дещо|трохи|значно)\s)(?:(?:вище|зверху|вгорі|угорі|нагорі)(?!\p{L})(?!,?\s+(?:ніж|за\s|від\s|середн|\d))|вище(?:наведен|згадан|вказан|зазначен|перелічен|показан)\p{L}*)/iu
}

/** Whether a reply places a card above its words; cards are drawn under them. */
export const placesCardAbove = (text: string): boolean => above.en.test(text) || above.uk.test(text)

const month = (locale: Locale, date: IsoDate) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" })
    .formatToParts(new Date(`${date}T00:00:00Z`))
    .find((part) => part.type === "month")?.value ?? ""

/** The days of a month a text names, written "2 January", "January 2" or "2-го січня". */
export const namedDays = (text: string, locale: Locale, date: IsoDate): readonly number[] => {
  const months = Array.from({ length: 12 }, (_, index) =>
    month(locale, IsoDate.make(`2027-${String(index + 1).padStart(2, "0")}-15`))
  ).concat(month(locale, date))
  const name = `(?:${[...new Set(months)].join("|")})`
  const pattern = new RegExp(`(\\d{1,2})(?:-?\\p{L}{1,3})?\\s+${name}|${name}\\s+(\\d{1,2})`, "giu")
  return [...text.matchAll(pattern)].map((match) => Number(match[1] ?? match[2]))
}

const Placed = Schema.Struct({ weekStart: Schema.String, day: Schema.Int })
const decodePlaced = Schema.decodeUnknownOption(Placed)

export interface Judged {
  readonly question: Question
  readonly good: boolean
  readonly reply: string
  /** Each tool call of the turn, as `name:outcome`. */
  readonly tools: readonly string[]
}

/** One question of a group, judged. */
export const judge = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  group: Group,
  question: Question,
  patience: Duration.Duration,
  today: IsoDate
) =>
  Effect.gen(function* () {
    const kitchen = kitchenWith(question.locale, today)
    const { outcome, text, tools } = yield* measure(model, question, patience, kitchen.layer)
    const saturday = saturdayOf(today)
    const day = Number(saturday.slice(8))
    const good = {
      cards: () => kitchen.written.length === 0 && repeatsNothing(text, question.locale),
      show: () => kitchen.written.length === 0,
      // Without a card there was no place to get wrong, so that run proves nothing.
      place: () => tools.some((tool) => tool.endsWith(":succeeded")) && !placesCardAbove(text),
      dates: () =>
        kitchen.written.some(({ input }) =>
          Option.exists(decodePlaced(input), (placed) => placed.weekStart === mondayOf(today) && placed.day === 5)
        ) &&
        namedDays(text, question.locale, saturday).length > 0 &&
        namedDays(text, question.locale, saturday).every((named) => named === day)
    }[group]
    return { question, good: outcome === "done" && good(), reply: text, tools } satisfies Judged
  })

/** Every question of a group `runs` times; prints each miss and the count for each language. */
export const evaluateGroup = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  group: Group,
  options: {
    readonly runs: number
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly today: IsoDate
    readonly print: (line: string) => void
  }
) =>
  Effect.gen(function* () {
    const asked = groupQuestions[group].flatMap((question) => Array.from({ length: options.runs }, () => question))
    const judged = yield* Effect.forEach(
      asked,
      (question) => judge(model, group, question, options.patience, options.today),
      { concurrency: options.concurrency }
    )
    for (const miss of judged.filter((each) => !each.good)) {
      options.print(`[${group}] missed: ${miss.question.message}\n  ${miss.reply.replaceAll("\n", "\n  ")}`)
    }
    options.print(`[${group}] ${refusedByTool(judged.flatMap((each) => each.tools))}`)
    for (const locale of ["en", "uk"] as const) {
      const runs = judged.filter((each) => each.question.locale === locale)
      options.print(
        `[${group}, ${locale}] good in ${String(runs.filter((each) => each.good).length)} of ${String(runs.length)} runs, ${dateInWords(locale, options.today)}`
      )
    }
    return judged
  })
