import { assert, describe, it } from "@effect/vitest"
import { SilpoProductId } from "@refood/domain"
import { Option } from "effect"
import { cardText, searchesText } from "../src/Card.ts"

const product = (title: string) => ({
  productId: SilpoProductId.make(title),
  title,
  price: 40,
  unit: "pcs",
  inStock: true
})

describe("the Silpo cards in Telegram", () => {
  it("list a part for each of several searches, the start of each", () => {
    const text = searchesText(
      [
        { query: Option.some("milk"), products: ["m1", "m2", "m3", "m4"].map(product) },
        { query: Option.some("eggs"), products: [product("e1")] }
      ],
      "en"
    )

    for (const part of ["milk:", "eggs:", "m3", "e1"]) {
      assert.include(text, part)
    }
    assert.notInclude(text, "m4")
  })

  it("give a cart quantity its unit", () => {
    const text = cardText(
      { _tag: "CartChange", diff: [{ productId: SilpoProductId.make("a"), from: 0, to: 0.4, unit: "kg" }] },
      "uk"
    )

    assert.include(text, "0 кг → 0,4 кг")
  })
})
