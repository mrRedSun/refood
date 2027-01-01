import { referenceFoods } from "@refood/domain"
import { assert, describe, it } from "@effect/vitest"
import { Confidence, Servings } from "@refood/domain"
import type { ImportDraft } from "@refood/importer"
import { Option, Schema } from "effect"
import { renderRecipeCard } from "../src/Card.ts"
import { splitMessage, telegramLimit } from "../src/Text.ts"

const graphemes = (text: string) =>
  Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment)

const pieces = ["борщ ", "👨‍👩‍👧‍👦", "й", "é", "🇺🇦", "\n", " ", "a", "<&>"]

describe("splitting messages", () => {
  it.prop(
    "never breaks a grapheme or passes the limit, and loses no text",
    [Schema.Array(Schema.Literals(pieces)).check(Schema.isMaxLength(60))],
    ([chosen]) => {
      const text = chosen.join("")
      const parts = splitMessage(text, 24, 1000)
      assert.isTrue(parts.every((part) => part.length <= 24))
      assert.deepStrictEqual(parts.flatMap(graphemes).join("").replaceAll(/\s/gu, ""), text.replaceAll(/\s/gu, ""))
      const whole = new Set(graphemes(text))
      assert.isTrue(parts.flatMap(graphemes).every((part) => whole.has(part) || /^\s+$/u.test(part)))
    }
  )

  it("caps the number of messages and marks what was left out", () => {
    const parts = splitMessage("слово ".repeat(5000), telegramLimit, 3)
    assert.strictEqual(parts.length, 3)
    assert.isTrue(parts.every((part) => part.length <= telegramLimit))
    assert.isTrue(parts[2]?.endsWith("…"))
  })
})

const draft: ImportDraft = {
  title: "Борщ <script>",
  locale: "uk",
  servings: Option.some(Servings.make(4)),
  ingredients: [
    {
      name: "буряк",
      amount: Option.none(),
      confidence: Option.some(Confidence.cases.Estimated.make({ basis: "usual" })),
      grams: Option.none(),
      nutrition: Option.none()
    }
  ],
  steps: Array.from({ length: 40 }, () => ({ text: "Варіть & мішайте. ".repeat(40), timerSeconds: Option.none() })),
  sourceUrl: Option.some("https://example.org/borshch?a=1&b=2"),
  grounding: []
}

describe("the recipe card", () => {
  it("escapes, marks estimates, keeps to Telegram's limit and keeps its footer", () => {
    const card = renderRecipeCard(draft, "uk", "Збережено.", referenceFoods)
    assert.isAtMost(card.length, telegramLimit)
    assert.include(card, "Борщ &lt;script&gt;")
    assert.include(card, "(оцінка)")
    assert.include(card, "Скорочено")
    assert.include(card, "a=1&amp;b=2")
    assert.isTrue(card.endsWith("Збережено."))
  })
})
