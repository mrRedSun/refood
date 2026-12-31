import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { clipText } from "../src/index.ts"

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

  it.prop(
    "is idempotent",
    [Schema.String, Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))],
    ([text, limit]) => {
      const once = clipText(text, limit, { measure: "utf16", ellipsis: "…" })
      return clipText(once, limit, { measure: "utf16", ellipsis: "…" }) === once
    }
  )

  it.prop(
    "never exceeds the limit and never splits a grapheme",
    [Schema.String, Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))],
    ([text, limit]) => {
      const clipped = clipText(text, limit, { measure: "utf16" })
      const kept = graphemes(clipped)
      const original = graphemes(text)
      return clipped.length <= Math.max(limit, 0) || clipped === text
        ? kept.every((segment, index) => segment === original[index])
        : false
    }
  )
})
