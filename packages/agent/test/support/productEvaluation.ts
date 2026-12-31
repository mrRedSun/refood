import {
  type Amount,
  type ItemMatch,
  type LineSearch,
  PositiveQuantity,
  ProductMatcher,
  productQuantities,
  ShoppingListItem,
  ShoppingListItemId,
  SilpoProductId,
  type Unit
} from "@refood/domain"
import { matchItems } from "@refood/mcp-server"
import { Clock, Effect, Option, Ref, Schema } from "effect"

// Runs the real matching over Silpo's recorded answers and says, line by line, whether the choice
// is the food asked for. The model is the caller's.

const Recorded = Schema.Struct({
  query: Schema.String,
  products: Schema.Array(
    Schema.Struct({
      id: SilpoProductId,
      title: Schema.String,
      price: Schema.Finite,
      unit: Schema.String,
      displayRatio: Schema.NullOr(Schema.String),
      weighted: Schema.Boolean,
      step: Schema.Finite,
      stock: Schema.Finite,
      inStock: Schema.Boolean
    })
  )
})
type Recorded = typeof Recorded.Type

/** A product as the matching takes it from Silpo. */
type SilpoProduct = Effect.Success<
  ReturnType<Parameters<typeof matchItems>[1]["searchProductsBatch"]>
>["found"][number][number]

/** One JSON object per line. */
export const readRecorded = (text: string) =>
  Effect.forEach(
    text.split("\n").filter((line) => line.trim() !== ""),
    (line) => Schema.decodeUnknownEffect(Schema.fromJsonString(Recorded))(line)
  )

const words = (query: string): ReadonlySet<string> =>
  new Set(
    query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 1)
  )

/**
 * The recorded answer to `query`, else to the recorded query that shares the most words with it
 * (at least half of both together), else nothing.
 */
export const closest = (recorded: readonly Recorded[], query: string): Option.Option<Recorded> => {
  const asked = words(query)
  const scored = recorded.map((entry) => {
    const known = words(entry.query)
    const shared = [...asked].filter((word) => known.has(word)).length
    return { entry, score: shared / Math.max(1, new Set([...asked, ...known]).size) }
  })
  const best = scored.toSorted((a, b) => b.score - a.score)[0]
  return best === undefined || best.score < 0.5 ? Option.none() : Option.some(best.entry)
}

const product = (raw: Recorded["products"][number]): SilpoProduct => ({
  ...raw,
  slug: raw.id,
  displayPrice: raw.price,
  oldPrice: null,
  companyId: null,
  branchId: null,
  image: null,
  specialPrices: null,
  externalProductId: null
})

interface Expected {
  readonly name: string
  readonly amount: readonly [number, Unit] | null
  /** Titles that are the food. Absent when no recorded product is. */
  readonly right?: RegExp
  /** Titles that `right` also matches and that are not the food. */
  readonly wrong?: RegExp
  /** Whether choosing nothing is as good as the food. */
  readonly mayBeEmpty?: boolean
  /** The least and most kilograms a right choice of a weighed product may put in the cart. */
  readonly kilograms?: readonly [number, number]
}

export interface EvaluatedList {
  readonly name: string
  readonly lines: readonly Expected[]
}

const rice = /^Рис /u
const otherRice = /червон|бурий|басмат|довгозерн|парбоілд|жасмин|асорті/iu
const chicken = /(філе|філейна).*куряч|куряч.*(філе|філейна)/iu
const processed = /гриль|по-французьки|в\/к|копчен|в.ялен|салат|ковбас|суш|фарширован|маринад/iu
const oil = /^Олія соняшникова/u
const onion = /^Цибуля( жовта| біла| мікс)?( ріпчаста| жовта| фасована)/u
const carrot = /^Морква/u
const cooked = /по-корейськ|варен|відварен/iu
const potato = /^Картопля/u
const fried = /Aviko|фрі|діпи|печена|чіпс/iu

/** The issue's curry, in the app's English, and a Ukrainian list over the other recorded foods. */
export const lists: readonly EvaluatedList[] = [
  {
    name: "en",
    lines: [
      { name: "Short-grain or Japanese rice", amount: [300, "g"], right: rice, wrong: otherRice },
      { name: "Chicken breast fillets", amount: [2, "piece"], right: chicken, wrong: processed },
      {
        name: "Plain flour, for dredging",
        amount: [50, "g"],
        right: /^Борошно.*пшеничне/u,
        wrong: /спельт|цільнозерн/u
      },
      { name: "Eggs, beaten", amount: [2, "piece"], right: /^Яйця курячі/u },
      { name: "Panko breadcrumbs", amount: [150, "g"], right: /Panko|панірувальн/iu, wrong: /спеці|Tempura/iu },
      { name: "Vegetable oil, for frying", amount: [200, "ml"], right: oil, wrong: /нерафінована/u },
      { name: "Onion", amount: [2, "piece"], right: onion, wrong: /гранульован|синя|шалот/u },
      { name: "Carrot", amount: [2, "piece"], right: carrot, wrong: cooked },
      { name: "Potatoes", amount: [2, "piece"], right: potato, wrong: fried },
      { name: "Lemons", amount: [10, "piece"], right: /^Лимон/u, kilograms: [0.9, 1.35] },
      {
        name: "Japanese curry roux blocks (e.g. Golden Curry, S&B)",
        amount: [100, "g"],
        right: /^Паста House of Asia|^Приправа «Каррі»/u,
        mayBeEmpty: true
      },
      { name: "Water or unsalted chicken stock", amount: [700, "ml"] },
      { name: "Vegetable oil, for the sauce", amount: [15, "ml"], right: oil, wrong: /нерафінована/u }
    ]
  },
  {
    name: "uk",
    lines: [
      { name: "Буряк", amount: [400, "g"], right: /^Буряк/u, wrong: cooked },
      { name: "Капуста білокачанна", amount: [500, "g"], right: /^Капуста (білоголова$|рання$)/u },
      { name: "Картопля", amount: [3, "piece"], right: potato, wrong: fried },
      { name: "Морква", amount: [1, "piece"], right: carrot, wrong: cooked },
      { name: "Цибуля", amount: [1, "piece"], right: onion, wrong: /гранульован|синя|шалот/u },
      { name: "Томатна паста", amount: [60, "g"], right: /^Паста томатна/u },
      {
        name: "Яловичина",
        amount: [500, "g"],
        right: /^Яловичина.*(охолоджен|Гуляш)/u,
        wrong: /тушкован|в.ялен|Jerky/u
      },
      { name: "Сметана", amount: [200, "g"], right: /^Сметана/u },
      { name: "Часник", amount: [3, "piece"], right: /^Часник$/u },
      { name: "Кріп свіжий", amount: [20, "g"], right: /^Кріп пучок/u },
      { name: "Лавровий лист", amount: [2, "piece"], right: /^Лист лавровий/u },
      { name: "Сіль", amount: null, right: /^Сіль/u },
      { name: "Лимон", amount: [1, "piece"], right: /^Лимон/u },
      { name: "Гарбуз", amount: [600, "g"] },
      // Silpo answers these with traps: drumsticks first, oil blends and canned fish, bottled water.
      { name: "Грудка куряча", amount: [500, "g"], right: chicken, wrong: processed },
      { name: "Олія рослинна", amount: [30, "ml"], right: oil, wrong: /нерафінована/u },
      { name: "Вода", amount: [1, "l"] }
    ]
  }
]

const itemOf = (line: Expected, index: number): ShoppingListItem => ({
  id: ShoppingListItemId.make(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
  name: line.name,
  amount: Option.map(Option.fromNullishOr(line.amount), ([quantity, unit]): Amount => ({
    quantity: PositiveQuantity.make(quantity),
    unit
  })),
  checked: false,
  source: "plan"
})

export type Verdict = "right" | "right (nothing)" | "WRONG" | "missing" | "not judged"

export const verdictOf = (line: Expected, match: ItemMatch, title: Option.Option<string>): Verdict => {
  if (Option.isSome(title)) {
    const quantity = Option.getOrUndefined(match.suggestion)?.quantity
    const [least, most] = line.kilograms ?? [0, Number.POSITIVE_INFINITY]
    const enough = quantity === undefined || (quantity >= least && quantity <= most)
    const fits = enough && line.right?.test(title.value) === true && line.wrong?.test(title.value) !== true
    return fits ? "right" : "WRONG"
  }
  if (match.unjudged === true) return "not judged"
  return line.right === undefined || line.mayBeEmpty === true ? "right (nothing)" : "missing"
}

export interface Row {
  readonly line: string
  readonly queries: readonly string[]
  readonly title: Option.Option<string>
  /** Cart quantity: kilograms for a weighed product, else packs. */
  readonly quantity: string
  readonly price: number
  readonly verdict: Verdict
}

export interface Evaluation {
  readonly rows: readonly Row[]
  /** What the app would put in the cart: each product once, for all of its lines together. */
  readonly cart: readonly string[]
  /** Queries answered by another recorded query, or by nothing. */
  readonly substitutes: readonly string[]
  readonly searchesMillis: number
  readonly judgeMillis: number
  readonly totalMillis: number
}

const timed = <A, E, R>(millis: Ref.Ref<number>, work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis
    return yield* work.pipe(
      Effect.ensuring(Effect.flatMap(Clock.currentTimeMillis, (end) => Ref.set(millis, end - start)))
    )
  })

/** One list through the real matching, with Silpo answered from `recorded`. */
export const evaluate = Effect.fnUntraced(function* (recorded: readonly Recorded[], list: EvaluatedList) {
  const matcher = yield* ProductMatcher
  const searchesMillis = yield* Ref.make(0)
  const judgeMillis = yield* Ref.make(0)
  const asked = yield* Ref.make<readonly Option.Option<LineSearch>[]>([])
  const substitutes: string[] = []
  const watched = ProductMatcher.of({
    searches: (lines) =>
      timed(searchesMillis, matcher.searches(lines)).pipe(Effect.tap((found) => Ref.set(asked, found))),
    judge: (lines) => timed(judgeMillis, matcher.judge(lines))
  })
  const items = list.lines.map(itemOf)
  const start = yield* Clock.currentTimeMillis
  // An empty cart: the choice is judged on the food alone.
  const readCart = Effect.succeed(new Map<SilpoProductId, number>())
  const searchProductsBatch = (queries: readonly string[]) =>
    Effect.succeed({
      slotPassed: false,
      found: queries.map((query) => {
        const entry = closest(recorded, query)
        if (Option.isNone(entry)) substitutes.push(`«${query}»: not recorded, empty answer`)
        else if (entry.value.query !== query) {
          substitutes.push(`«${query}»: not recorded, answered as «${entry.value.query}»`)
        }
        return Option.match(entry, { onNone: () => [], onSome: (found) => found.products.map(product) })
      })
    })
  const matches = yield* matchItems(items, { readCart, searchProductsBatch }).pipe(
    Effect.provideService(ProductMatcher, watched)
  )
  const end = yield* Clock.currentTimeMillis
  const searches = yield* Ref.get(asked)
  const rows = list.lines.map((line, index): Row => {
    const match = matches[index]
    if (match === undefined) throw new Error("A line has no match")
    const suggestion = Option.getOrUndefined(match.suggestion)
    const chosen = match.candidates.find((candidate) => candidate.productId === suggestion?.productId)
    const title = Option.map(Option.fromUndefinedOr(chosen), (candidate) => candidate.title)
    return {
      line: line.name,
      queries: Option.match(searches[index] ?? Option.none(), {
        onNone: () => [line.name],
        onSome: (search) => search.queries
      }),
      title,
      quantity:
        chosen === undefined || suggestion === undefined
          ? "-"
          : chosen.weighted === true
            ? `${String(suggestion.quantity)} kg`
            : `${String(suggestion.quantity)} × ${chosen.displayRatio ?? chosen.unit}`,
      price: chosen === undefined || suggestion === undefined ? 0 : chosen.price * suggestion.quantity,
      verdict: verdictOf(line, match, title)
    }
  })
  const chosenLines = matches.flatMap((match, index) => {
    const suggested = Option.getOrUndefined(match.suggestion)?.productId
    const chosen = match.candidates.find((candidate) => candidate.productId === suggested)
    const item = items[index]
    return chosen === undefined || item === undefined
      ? []
      : [{ product: chosen, amount: item.amount, gramsPerPiece: match.gramsPerPiece, name: item.name }]
  })
  const cart = [...productQuantities(chosenLines)].map(([productId, quantity]) => {
    const sharing = chosenLines.filter((line) => line.product.productId === productId)
    const title = sharing[0]?.product.title ?? productId
    return `${String(quantity)} of ${title} for ${sharing.map((line) => line.name).join(" + ")}`
  })
  return {
    rows,
    cart,
    substitutes: [...new Set(substitutes)],
    searchesMillis: yield* Ref.get(searchesMillis),
    judgeMillis: yield* Ref.get(judgeMillis),
    totalMillis: end - start
  } satisfies Evaluation
})

const count = (rows: readonly Row[], verdict: Verdict): number => rows.filter((row) => row.verdict === verdict).length

/** Totals over several runs, as one line each. */
export const summary = (evaluations: readonly Evaluation[]): string => {
  const rows = evaluations.flatMap((evaluation) => evaluation.rows)
  const chosen = rows.filter((row) => Option.isSome(row.title)).length
  return [
    `lines ${String(rows.length)}, chosen ${String(chosen)} (${String(Math.round((100 * chosen) / Math.max(1, rows.length)))}%)`,
    ...(["right", "right (nothing)", "WRONG", "missing", "not judged"] as const).map(
      (verdict) => `${verdict}: ${String(count(rows, verdict))}`
    )
  ].join(", ")
}

export const report = (name: string, evaluation: Evaluation): string =>
  [
    `== ${name}: ${String(evaluation.rows.length)} lines, ${String(evaluation.totalMillis)} ms (search words ${String(evaluation.searchesMillis)} ms, judging ${String(evaluation.judgeMillis)} ms, Silpo not included)`,
    ...evaluation.rows.map(
      (row) =>
        `  ${row.verdict.padEnd(15)} ${row.line} | ${row.queries.join("; ") || "(not searched)"} | ${Option.getOrElse(row.title, () => "(nothing)")} | ${row.quantity} | ₴${row.price.toFixed(0)}`
    ),
    ...evaluation.cart.map((line) => `  cart: ${line}`),
    ...evaluation.substitutes.map((note) => `  note: ${note}`)
  ].join("\n")
