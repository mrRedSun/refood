import {
  clipText,
  ingredientKey,
  type LineSearch,
  type OfferedLine,
  ProductMatcher,
  ProductMatcherUnavailable,
  type ShopLine
} from "@refood/domain"
import { Array as Arr, type Duration, Effect, Layer, Option, Ref, Schema } from "effect"
import { type AiError, LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { withModelSession } from "./ModelProvider.ts"
import { quote, quotingRule } from "./Quoting.ts"

// `ProductMatcher` as model calls without tools: one that writes the shop queries for the whole
// list and one that judges what the shop answered. Line names and product titles are outside text,
// so both are quoted data, and an answer can only point at positions it was given.

/** Lines asked about in one call, so a long list cannot outgrow one answer. */
const linesPerCall = 30
/** Search words kept by line name, oldest dropped first. */
const remembered = 2000
const queriesPerLine = 3
const patience: { readonly searches: Duration.Input; readonly judge: Duration.Input } = {
  searches: "10 seconds",
  judge: "15 seconds"
}

export const searchInstructions = [
  "You write search queries for a Ukrainian supermarket, whose catalogue is in Ukrainian, so that it can find each line of a shopping list.",
  quotingRule,
  "The quoted data is a JSON array of lines, each with its number, the ingredient as a recipe names it (in English or Ukrainian) and the amount needed.",
  "Answer for every line, with its number and:",
  "queries: one to three short Ukrainian shop queries, one to three words each, for the plain product a cook would buy, most likely first.",
  "Leave out preparation notes (for frying, beaten, chopped, to taste), amounts, and brands given as examples.",
  "Name the plain food so that the shop finds it rather than a product that only mentions it:",
  "onion is «цибуля ріпчаста», carrot is «морква», potatoes «картопля», eggs «яйця курячі», plain flour «борошно пшеничне», lemon «лимон».",
  "Add a second query when the shop could name the product otherwise, or when the line offers alternatives.",
  "Give an empty list when nothing needs buying: tap water, ice, or a line that accepts tap water as it is («water or stock»).",
  "gramsPerPiece: what one piece typically weighs in grams (an onion 100, a carrot 90, a potato 130, a lemon 120, an egg 60,",
  "a garlic clove 5). Every line whose amount is in pieces must have a number, and a typical estimate is fine.",
  "null is only for lines in grams or millilitres, or with no amount."
].join(" ")

export const judgeInstructions = [
  "You check what a supermarket's search returned for each line of a shopping list, before anything is put in a cart.",
  quotingRule,
  "The quoted data is a JSON array of lines, each with its number, the ingredient asked for, the amount needed and the products found,",
  "each with its number, its title (Ukrainian) and its pack size.",
  "Answer for every line with its number and fits: the numbers of the products that are that food in the form the line asks for,",
  "the one a home cook would buy first. Prefer the ordinary, plain, fresh product and a pack close to the amount needed.",
  "A search matches words, so many products only mention the food or share letters with it. Reject anything that is not the food itself:",
  "ready meals, soups, salads, snacks, sweets, drinks, sauces and seasoning mixes, cosmetics, cleaning products, baby food, pet food,",
  "and dried, powdered, frozen, smoked, boiled or pickled forms, unless the line asks for that form.",
  "Titles shorten words: «в/к» boiled and smoked, «с/к» raw smoked, «х/к» cold smoked, «г/к» hot smoked, «с/в» dry-cured,",
  "«с/б» in a glass jar, «з/б» in a tin, «в/ґ» highest grade (which is fine), «зам.» and «с/м» frozen.",
  "A sachet of a few grams of an herb, garlic or onion is the dried spice, even when the title does not say so.",
  "When nothing fits, give an empty list: a missing product is far better than a wrong one."
].join(" ")

const SearchAnswer = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      line: Schema.Int,
      queries: Schema.Array(Schema.String),
      gramsPerPiece: Schema.NullOr(Schema.Finite)
    })
  )
})

const JudgeAnswer = Schema.Struct({
  lines: Schema.Array(Schema.Struct({ line: Schema.Int, fits: Schema.Array(Schema.Int) }))
})

const amountText = ({ amount }: ShopLine): string =>
  Option.match(amount, { onNone: () => "not said", onSome: ({ quantity, unit }) => `${String(quantity)} ${unit}` })

/** The model's words for a line, held to what a shop search and a quantity can use. */
const searchOf = (answer: (typeof SearchAnswer.Type)["lines"][number]): LineSearch => {
  const grams = answer.gramsPerPiece
  return {
    queries: Arr.dedupe(
      answer.queries.map((query) => clipText(query.trim(), 60, { measure: "utf16" })).filter((query) => query !== "")
    ).slice(0, queriesPerLine),
    gramsPerPiece: grams !== null && grams >= 1 && grams <= 10_000 ? Option.some(grams) : Option.none()
  }
}

/**
 * `ProductMatcher` over the configured model. Search words are remembered by line name, so a list
 * matched again costs one call. Each call is its own job with a fresh `x-opencode-session` and a
 * time limit, and a failure is `ProductMatcherUnavailable`. Logs carry the step and the reason,
 * never a name or a title.
 */
export const ProductMatcherLive: Layer.Layer<
  ProductMatcher,
  never,
  LanguageModel.LanguageModel | SecureRandom.SecureRandom
> = Layer.effect(
  ProductMatcher,
  Effect.gen(function* () {
    const model = yield* LanguageModel.LanguageModel
    const random = yield* SecureRandom.SecureRandom
    const known = yield* Ref.make<ReadonlyMap<string, LineSearch>>(new Map())

    const unavailable = (step: keyof typeof patience, reason: string, cause: unknown) =>
      Effect.logWarning("Product matching failed").pipe(
        Effect.annotateLogs({ step, reason }),
        Effect.andThen(Effect.fail(new ProductMatcherUnavailable({ cause })))
      )

    const prompt = (instructions: string, data: unknown) => [
      { role: "system" as const, content: instructions },
      { role: "user" as const, content: quote(data) }
    ]

    /** A model call as its own job, within the step's time limit, its failures as one error. */
    const ask = <A, R>(step: keyof typeof patience, call: Effect.Effect<{ readonly value: A }, AiError.AiError, R>) =>
      Effect.gen(function* () {
        const session = yield* random.uuidV4()
        const response = yield* call.pipe(withModelSession(session), Effect.timeout(patience[step]))
        return response.value
      }).pipe(
        Effect.catchTags({
          AiError: (error) => unavailable(step, error.reason._tag, error),
          TimeoutError: (error) => unavailable(step, "Timeout", error)
        })
      )

    /** `answer` for `items` in calls of `linesPerCall`, its results in the order of the items. */
    const inCalls = <A, B, E>(
      items: readonly A[],
      answer: (chunk: readonly A[]) => Effect.Effect<readonly B[], E>
    ): Effect.Effect<readonly B[], E> =>
      Effect.map(Effect.forEach(Arr.chunksOf(items, linesPerCall), answer, { concurrency: 4 }), (chunks) =>
        chunks.flat()
      )

    const searches = Effect.fn("ProductMatcher.searches")(function* (lines: readonly ShopLine[]) {
      const cache = yield* Ref.get(known)
      // A counted line and a weighed one of the same name want different weights per piece.
      const keyOf = (line: ShopLine) =>
        `${ingredientKey(line.name)}|${Option.getOrElse(
          Option.map(line.amount, (a) => a.unit),
          () => ""
        )}`
      const unknown = Arr.dedupeWith(
        lines.filter((line) => !cache.has(keyOf(line))),
        (a, b) => keyOf(a) === keyOf(b)
      )
      const asked = yield* inCalls(unknown, (chunk) =>
        Effect.map(
          ask(
            "searches",
            model.generateObject({
              objectName: "shop_searches",
              schema: SearchAnswer,
              prompt: prompt(
                searchInstructions,
                chunk.map((line, index) => ({ line: index + 1, ingredient: line.name, amount: amountText(line) }))
              )
            })
          ),
          (answer) =>
            chunk.map((line, index) => {
              const found = answer.lines.find((entry) => entry.line === index + 1)
              return [keyOf(line), Option.map(Option.fromUndefinedOr(found), searchOf)] as const
            })
        )
      )
      const fresh = asked.flatMap(([key, search]) => (Option.isSome(search) ? [[key, search.value] as const] : []))
      const all = new Map([...cache, ...fresh])
      yield* Ref.update(known, (current) => new Map([...current, ...fresh].slice(-remembered)))
      return lines.map((line) => Option.fromUndefinedOr(all.get(keyOf(line))))
    })

    const judge = Effect.fn("ProductMatcher.judge")(function* (lines: readonly OfferedLine[]) {
      return yield* inCalls(lines, (chunk) =>
        Effect.map(
          ask(
            "judge",
            model.generateObject({
              objectName: "shop_judgement",
              schema: JudgeAnswer,
              prompt: prompt(
                judgeInstructions,
                chunk.map(({ line, products }, index) => ({
                  line: index + 1,
                  ingredient: line.name,
                  amount: amountText(line),
                  products: products.map((product, position) => ({ product: position + 1, ...product }))
                }))
              )
            })
          ),
          (answer) =>
            chunk.map(({ products }, index) =>
              Option.map(
                Option.fromUndefinedOr(answer.lines.find((entry) => entry.line === index + 1)),
                // Only positions that were offered count, each once.
                ({ fits }) =>
                  Arr.dedupe(fits)
                    .filter((number) => number >= 1 && number <= products.length)
                    .map((number) => number - 1)
              )
            )
        )
      )
    })

    return ProductMatcher.of({ searches, judge })
  })
)
