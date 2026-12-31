import { assert, describe, it } from "@effect/vitest"
import { isUnaskedCured, ShoppingListItemId } from "@refood/domain"
import { Effect, Layer, Option, Schema, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { readFile } from "node:fs/promises"
import { ProductMatcherLive, quoteClose, quoteOpen } from "../src/index.ts"
import { closest, evaluate, lists, readRecorded, report, summary, verdictOf } from "./support/productEvaluation.ts"

const textOf = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .map((part: unknown) =>
          typeof part === "object" && part !== null && "text" in part && typeof part.text === "string" ? part.text : ""
        )
        .join("")
    : String(content)

const Asked = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      line: Schema.Int,
      ingredient: Schema.String,
      products: Schema.optionalKey(Schema.Array(Schema.Unknown))
    })
  )
)

/** Searches the onion and the carrot by the right words, and takes the first product offered. */
const scripted = Layer.effect(
  LanguageModel.LanguageModel,
  LanguageModel.make({
    generateText: (options) => {
      const asked = options.prompt.content
        .filter((message) => message.role === "user")
        .map((message) => textOf(message.content))
        .join("")
      const data = Schema.decodeUnknownSync(Asked)(asked.slice(quoteOpen.length, -quoteClose.length))
      const words: Readonly<Record<string, readonly string[]>> = {
        Lemons: ["лимон"],
        Onion: ["цибуля ріпчаста"],
        Carrot: ["морква"]
      }
      const answer = {
        lines: data.map((entry) =>
          entry.products === undefined
            ? {
                line: entry.line,
                queries: words[entry.ingredient] ?? [],
                gramsPerPiece: entry.ingredient === "Lemons" ? null : 100
              }
            : { line: entry.line, fits: [1] }
        )
      }
      return Effect.succeed([{ type: "text" as const, text: JSON.stringify(answer) }])
    },
    streamText: () => Stream.empty
  })
)

const uuid = "00000000-0000-4000-8000-000000000000"

describe("the product matching evaluation", () => {
  it.effect("runs the matching over the recorded answers and counts each line", () =>
    Effect.gen(function* () {
      const text = yield* Effect.promise(() =>
        readFile(new URL("fixtures/silpo-search.jsonl", import.meta.url), "utf8")
      )
      const recorded = yield* readRecorded(text)
      assert.strictEqual(Option.getOrUndefined(closest(recorded, "морква мита свіжа"))?.query, "морква мита")
      assert.isTrue(Option.isNone(closest(recorded, "кокосове молоко")))
      // The traps in Silpo's real answers count as wrong choices if one is ever made.
      const [, ukrainian] = lists
      const trap = (query: string, line: string, taken: (title: string) => boolean) => {
        const expected = ukrainian?.lines.find((entry) => entry.name === line)
        const titles = closest(recorded, query).pipe(
          Option.map((entry) => entry.products.map((offered) => offered.title).filter(taken)),
          Option.getOrElse(() => [])
        )
        assert.isDefined(expected)
        assert.isAbove(titles.length, 0, query)
        for (const title of titles) {
          const match = { itemId: ShoppingListItemId.make(uuid), candidates: [], suggestion: Option.none() }
          assert.strictEqual(verdictOf(expected, match, Option.some(title)), "WRONG", title)
        }
      }
      trap("грудка куряча", "Грудка куряча", (title) => /гомілк|стегенц|гриль|крил/iu.test(title))
      trap("олія рослинна", "Олія рослинна", (title) => /^Суміш|Сардини|Тунець|кокосова/u.test(title))
      trap("вода питна", "Вода", () => true)
      trap("філе курячої грудки", "Грудка куряча", (title) => title.includes("в/к"))
      trap("кріп свіжий", "Кріп свіжий", (title) => /Премія|сушен/u.test(title))
      const [english] = lists
      assert.isDefined(english)
      const evaluation = yield* evaluate(recorded, english)
      const carrot = evaluation.rows.find((row) => row.line === "Carrot")
      assert.deepStrictEqual([carrot?.verdict, carrot?.quantity], ["right", "0.5 kg"])
      const lemons = evaluation.rows.find((row) => row.line === "Lemons")
      assert.strictEqual(lemons?.verdict, "right")
      assert.include(report("en", evaluation), "Морква")
      assert.include(summary([evaluation]), "WRONG: 0")
    }).pipe(Effect.provide(ProductMatcherLive.pipe(Layer.provide([scripted, SecureRandom.layerWebCrypto]))))
  )

  it.effect("the cured title rule drops only smoked and cured meat from Silpo's recorded answers", () =>
    Effect.gen(function* () {
      const text = yield* Effect.promise(() =>
        readFile(new URL("fixtures/silpo-search.jsonl", import.meta.url), "utf8")
      )
      const titles = (yield* readRecorded(text)).flatMap((entry) => entry.products.map((offered) => offered.title))
      const dropped = [...new Set(titles.filter((title) => isUnaskedCured("Chicken breast fillets", title)))]
      assert.include(dropped, "Філе грудинки курячої Ситий двір в/к")
      for (const title of dropped) assert.match(title, /філе|ковбас|кабанос|салям|м'яс|балик|грудин|шинк|бекон/iu)
      assert.notInclude(dropped, "Філе куряче «Епікур» охолоджене, малий лоток")
    })
  )
})
