import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { afterAmount, RecipeStep, type StepPart, stepParts, stepSentence } from "../src/index.ts"

const step = (text: string, uses = 2): RecipeStep =>
  Schema.decodeUnknownSync(RecipeStep)({
    text,
    timerSeconds: null,
    uses: Array.from({ length: uses }, (_, ingredient) => ({ ingredient }))
  })

const text = (value: string): StepPart => ({ _tag: "Text", text: value })
const use = (position: number, words: string): StepPart => ({ _tag: "Use", use: position, words })
const shown = (parts: readonly StepPart[]): string =>
  parts.map((part) => (part._tag === "Text" ? part.text : part.words)).join("")

describe("stepParts", () => {
  it("gives a sentence without references back as it is", () => {
    for (const sentence of ["Bring to a boil.", "  Mix {well} | serve  ", "Use a {0} pan}", "Ріжте | кубиками"]) {
      assert.deepStrictEqual(stepParts(step(sentence)), [text(sentence)])
    }
  })

  it("splits a Ukrainian sentence around its references", () => {
    assert.deepStrictEqual(stepParts(step("Розтопіть {{0|масла}} і всипте {{1|борошна}} в сотейник.")), [
      text("Розтопіть "),
      use(0, "масла"),
      text(" і всипте "),
      use(1, "борошна"),
      text(" в сотейник.")
    ])
  })

  it("keeps references that stand at the ends or side by side", () => {
    assert.deepStrictEqual(stepParts(step("{{0|Butter}}{{1|flour}}")), [use(0, "Butter"), use(1, "flour")])
  })

  it("keeps both places of a use named twice", () => {
    assert.deepStrictEqual(stepParts(step("Add {{0|the milk}}, then more of {{0|the milk}}.")), [
      text("Add "),
      use(0, "the milk"),
      text(", then more of "),
      use(0, "the milk"),
      text(".")
    ])
  })

  it("takes a | in the words as part of them", () => {
    assert.deepStrictEqual(stepParts(step("{{0|salt | pepper}}")), [use(0, "salt | pepper")])
  })

  it("reads a reference to no use as its words", () => {
    assert.deepStrictEqual(stepParts(step("Add {{2|flour}} now.")), [text("Add flour now.")])
    assert.deepStrictEqual(stepParts({ text: "Add {{0|flour}}.", timerSeconds: step("x").timerSeconds }), [
      text("Add flour.")
    ])
  })

  it("drops a reference with blank words", () => {
    assert.deepStrictEqual(stepParts(step("Add {{0|}}now.")), [text("Add now.")])
    assert.deepStrictEqual(stepParts(step("Add {{0| }}now.")), [text("Add  now.")])
    assert.deepStrictEqual(stepParts(step("{{0|}}")), [])
  })

  it("reads a malformed reference as its words", () => {
    for (const [sentence, expected] of [
      ["Add {{0|flour} now.", "Add flour now."],
      ["Add {{0|flour now.", "Add flour now."],
      ["Add {0|flour}} now.", "Add flour now."],
      ["Add {{x|flour}} now.", "Add flour now."],
      ["Add {{flour}} now.", "Add flour now."],
      ["Add {{ 0 |flour}} now.", "Add flour now."],
      ["Add {{-1|flour}} now.", "Add flour now."],
      ["Add {{0|{flour}}} now.", "Add flour now."],
      ["Add {{0|fl{our}} now.", "Add flour now."],
      ["Add flour}} now.", "Add flour now."]
    ] as const) {
      assert.deepStrictEqual(stepParts(step(sentence)), [text(expected)], sentence)
    }
  })

  it("keeps the good references around a malformed one", () => {
    assert.deepStrictEqual(stepParts(step("{{0|Butter}}, {{1|flour} and {{{1|milk}}}.")), [
      use(0, "Butter"),
      text(", flour and "),
      use(1, "milk"),
      text(".")
    ])
  })

  it("reads a sentence of the greatest length", () => {
    const reference = "{{0|flour}}"
    const long = reference + "a".repeat(4000 - reference.length)
    assert.deepStrictEqual(stepParts(step(long)), [use(0, "flour"), text("a".repeat(4000 - reference.length))])
  })

  const piece = Schema.Literals(["{", "}", "{{", "}}", "|", "0", "1", "9", " ", "масла", "{{0|", "{{1|молока}}"])
  const sentence = Schema.Array(piece).check(Schema.isMaxLength(30))

  it.prop("never shows a doubled brace or an empty or split piece of text", [sentence], ([pieces]) => {
    const parts = stepParts(step(pieces.join("") + "."))
    assert.notMatch(shown(parts), /\{\{|\}\}/u)
    for (const [index, part] of parts.entries()) {
      if (part._tag === "Text") {
        assert.notStrictEqual(part.text, "")
        assert.notStrictEqual(parts[index + 1]?._tag, "Text")
      } else {
        assert.notMatch(part.words, /[{}]/u)
        assert.isBelow(part.use, 2)
      }
    }
  })
})

describe("a sentence that ends on pieces", () => {
  it("takes one full stop after the unit's own", () => {
    assert.strictEqual(afterAmount("2 шт.", ". Далі"), " Далі")
    assert.strictEqual(afterAmount("2 шт.", ", потім"), ", потім")
    assert.strictEqual(afterAmount("2 шт.", "... і все"), "... і все")
    assert.strictEqual(afterAmount("10 г", "."), ".")
  })

  it("reads right in the plain text, where the amount stands in brackets", () => {
    const step = Schema.decodeUnknownSync(RecipeStep)({
      text: "Додати {{0|яйця}}.",
      timerSeconds: null,
      uses: [{ ingredient: 0, amount: { quantity: 2, unit: "piece" } }]
    })
    assert.strictEqual(stepSentence(step, "uk"), "Додати яйця (2 шт.).")
  })
})
