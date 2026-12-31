import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { clipText, type LengthMeasure } from "../src/index.ts"

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const graphemes = (text: string): readonly string[] => Array.from(segmenter.segment(text), (s) => s.segment)

describe("clipText", () => {
  it("leaves a text that fits unchanged", () => {
    assert.strictEqual(clipText("Борщ", 4), "Борщ")
  })

  it("keeps a combining mark with its letter", () => {
    // "й" written as "и" plus a combining breve is one grapheme of two UTF-16 units.
    const text = "Ми\u0306ка"
    assert.strictEqual(clipText(text, 2), "Ми\u0306")
    assert.strictEqual(clipText(text, 2, { measure: "utf16" }), "М")
    assert.strictEqual(clipText(text, 3, { measure: "utf16" }), "Ми\u0306")
  })

  it("drops a whole emoji sequence rather than splitting it", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"
    assert.strictEqual(clipText(`ab${family}`, 3, { measure: "utf16" }), "ab")
    assert.strictEqual(clipText(`ab${family}cd`, 3), `ab${family}`)
  })

  it("counts the ellipsis toward the limit", () => {
    assert.strictEqual(clipText("Вареники з картоплею", 9, { ellipsis: "…" }), "Вареники…")
    assert.strictEqual(clipText("Вареники", 1, { ellipsis: "…" }), "")
  })

  it("counts UTF-8 bytes when asked", () => {
    // Each Cyrillic letter is two bytes in UTF-8.
    assert.strictEqual(clipText("Сало", 5, { measure: "utf8" }), "Са")
  })

  it("counts UTF-8 bytes by code point: 1 for ASCII, 2 for Cyrillic, 3 for CJK, 4 for emoji", () => {
    for (const [text, bytes] of [
      ["a", 1],
      ["ї", 2],
      ["食", 3],
      ["\u{1F35C}", 4]
    ] as const) {
      assert.strictEqual(clipText(text, bytes, { measure: "utf8" }), text)
      assert.strictEqual(clipText(text, bytes - 1, { measure: "utf8" }), "")
    }
  })

  it("clips everything away for a limit that is not a number or is below zero", () => {
    assert.strictEqual(clipText("abcdef", Number.NaN, { ellipsis: "…" }), "")
    assert.strictEqual(clipText("abcdef", -1), "")
    assert.strictEqual(clipText("abcdef", Number.POSITIVE_INFINITY), "abcdef")
  })

  // Texts built from the segments that are easy to split wrongly: Cyrillic, combining marks, ZWJ
  // families, flags, a lone regional indicator, skin tones, Hangul syllables and CRLF.
  const segments = [
    "a",
    " ",
    "Ї",
    "ж",
    "и\u0306",
    "e\u0301\u0302",
    "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
    "\u{1F1FA}\u{1F1E6}",
    "\u{1F1FA}",
    "\u{1F44D}\u{1F3FD}",
    "\u1100\u1161\u11A8",
    "\r\n",
    "食",
    "\u{1F35C}"
  ] as const
  const text = Schema.Array(Schema.Literals(segments))
  const limit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
  const measures: readonly LengthMeasure[] = ["graphemes", "utf16", "utf8"]
  const sizeOf = (value: string, measure: LengthMeasure): number =>
    measure === "graphemes"
      ? graphemes(value).length
      : measure === "utf16"
        ? value.length
        : Array.from(value).reduce((bytes, char) => {
            const code = char.codePointAt(0) ?? 0
            return bytes + (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4)
          }, 0)

  it.prop("is idempotent in every measure", [text, limit], ([parts, max]) =>
    measures.every((measure) => {
      const once = clipText(parts.join(""), max, { measure, ellipsis: "…" })
      return clipText(once, max, { measure, ellipsis: "…" }) === once
    })
  )

  it.prop("never exceeds the limit and never splits a grapheme, in every measure", [text, limit], ([parts, max]) =>
    measures.every((measure) => {
      const whole = parts.join("")
      const clipped = clipText(whole, max, { measure, ellipsis: "…" })
      const original = graphemes(whole)
      const kept = graphemes(clipped.endsWith("…") && clipped !== whole ? clipped.slice(0, -1) : clipped)
      return sizeOf(clipped, measure) <= max && kept.every((segment, index) => segment === original[index])
    })
  )
})
