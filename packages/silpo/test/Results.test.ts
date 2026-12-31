import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { parseToolResult, SilpoProduct, toolPayload } from "../src/Tools.ts"

const Search = Schema.Struct({ products: Schema.Array(SilpoProduct) })
const beet = {
  id: "00000000-0000-4000-8000-000000001001",
  title: "Буряк столовий",
  slug: "buriak-stolovyi-1001",
  price: 24.5,
  displayPrice: 2.45,
  oldPrice: null,
  unit: "kg",
  displayRatio: "100г",
  weighted: true,
  step: 0.35,
  stock: 15,
  inStock: true,
  companyId: "00000000-0000-4000-8000-00000000c010",
  branchId: "00000000-0000-4000-8000-00000000b001",
  image: null,
  specialPrices: null,
  externalProductId: 1001
}

describe("tool results", () => {
  it.effect("reads structuredContent with the tool's schema", () =>
    Effect.gen(function* () {
      const parsed = yield* parseToolResult(Search, { content: [], structuredContent: { products: [beet] } })
      assert.strictEqual(parsed.products[0]?.title, "Буряк столовий")
      assert.strictEqual(parsed.products[0]?.weighted, true)
      assert.strictEqual(parsed.products[0]?.step, 0.35)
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
      const zeroStep = yield* Effect.flip(
        parseToolResult(Search, { content: [], structuredContent: { products: [{ ...beet, step: 0 }] } })
      )
      assert.strictEqual(zeroStep.reason, "MalformedResponse")
      const prose = yield* Effect.flip(parseToolResult(Search, { content: [{ type: "text", text: "Done!" }] }))
      assert.strictEqual(prose.reason, "MalformedResponse")
    })
  )

  it("finds no payload in an image block", () => {
    assert.isTrue(Option.isNone(toolPayload({ content: [{ type: "image", data: "", mimeType: "image/png" }] })))
  })
})
