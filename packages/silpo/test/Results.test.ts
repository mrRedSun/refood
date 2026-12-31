import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { parseToolResult, SilpoProduct, toolPayload } from "../src/Tools.ts"
import { Schema } from "effect"

const Search = Schema.Struct({ products: Schema.Array(SilpoProduct) })
const beet = { id: "p-beet", title: "Буряк столовий", price: 18.5, unit: "kg", inStock: true }

describe("tool results", () => {
  it.effect("reads structuredContent with the tool's schema", () =>
    Effect.gen(function* () {
      const parsed = yield* parseToolResult(Search, { content: [], structuredContent: { products: [beet] } })
      assert.strictEqual(parsed.products[0]?.title, "Буряк столовий")
    })
  )

  it.effect("falls back to JSON in the first text block", () =>
    Effect.gen(function* () {
      const parsed = yield* parseToolResult(Search, {
        content: [{ type: "text", text: JSON.stringify({ products: [beet] }) }]
      })
      assert.strictEqual(parsed.products.length, 1)
    })
  )

  it.effect("fails a result marked isError, and one that does not match the schema", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(parseToolResult(Search, { content: [], isError: true }))
      assert.strictEqual(failed.reason, "ToolFailed")
      const negative = yield* Effect.flip(
        parseToolResult(Search, { content: [], structuredContent: { products: [{ ...beet, price: -1 }] } })
      )
      assert.strictEqual(negative.reason, "MalformedResponse")
      const prose = yield* Effect.flip(parseToolResult(Search, { content: [{ type: "text", text: "Done!" }] }))
      assert.strictEqual(prose.reason, "MalformedResponse")
    })
  )

  it("finds no payload in an image block", () => {
    assert.isTrue(Option.isNone(toolPayload({ content: [{ type: "image", data: "", mimeType: "image/png" }] })))
  })
})
