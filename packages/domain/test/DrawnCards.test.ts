import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { ChatCard, drawnCards } from "../src/index.ts"

const card = (n: number, value: unknown) =>
  Schema.decodeUnknownSync(ChatCard)({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, card: value })

const products = (n: number, query?: string, price = 40) =>
  card(n, {
    _tag: "Products",
    ...(query === undefined ? {} : { query }),
    products: [{ productId: "sku", title: "Milk", price, unit: "pcs", inStock: true }]
  })

const outline = (cards: readonly ChatCard[]) =>
  drawnCards(cards).map((drawn) =>
    drawn._tag === "Card"
      ? drawn.card._tag
      : drawn.searches.map(
          (search) => `${Option.getOrElse(search.query, () => "?")} ${String(search.products[0]?.price)}`
        )
  )

const note = card(9, { _tag: "KitchenNote", noteId: "00000000-0000-4000-8000-000000000099", text: "No pork" })

describe("drawn cards", () => {
  it("put a reply's searches in one card, a query asked again once", () => {
    assert.deepStrictEqual(outline([products(1, "milk"), note, products(2, "eggs"), products(3, "milk", 50)]), [
      ["eggs 40", "milk 50"],
      "KitchenNote"
    ])
  })

  it("keep every search of a reply stored without queries", () => {
    assert.deepStrictEqual(outline([products(1), products(2)]), [["? 40", "? 40"]])
  })

  it("leave searches out beside a cart change", () => {
    const cart = card(8, { _tag: "CartChange", diff: [{ productId: "sku", from: 0, to: 1 }] })

    assert.deepStrictEqual(outline([products(1), products(2), cart]), ["CartChange"])
  })
})
