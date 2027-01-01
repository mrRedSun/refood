import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import {
  cartEstimate,
  lineCost,
  type ProductOffer,
  proposedLines,
  type ProposedProduct,
  SilpoProductId
} from "../src/index.ts"

const tea = SilpoProductId.make("tea")
const salt = SilpoProductId.make("salt")

const offer = (overrides: Partial<ProductOffer> = {}): ProductOffer => ({
  weighted: false,
  price: 45,
  inStock: true,
  ...overrides
})

const catalogue = (...products: readonly ProposedProduct[]) =>
  new Map(products.map((product) => [product.productId, product]))

const teaAt = (inCart?: number, found: ProductOffer = offer()): ProposedProduct => ({
  productId: tea,
  title: "Tea",
  offer: found,
  ...(inCart === undefined ? {} : { inCart })
})

const effectOf = (quantity: number, inCart: number | undefined, mode?: "fill" | "set") =>
  Option.getOrThrow(
    proposedLines(
      { items: [{ productId: tea, quantity }], ...(mode === undefined ? {} : { mode }) },
      catalogue(teaAt(inCart))
    )
  )[0]?.effect

describe("what a proposed cart change does", () => {
  it.each([
    [2, 0, "set", { _tag: "Added", to: 2 }],
    [3, 1, "set", { _tag: "Changed", from: 1, to: 3 }],
    [1, 3, "set", { _tag: "Changed", from: 3, to: 1 }],
    [2, 2, "set", { _tag: "Unchanged", to: 2 }],
    [0, 2, "set", { _tag: "Removed", from: Option.some(2), to: 0 }],
    [2, undefined, "set", { _tag: "Set", to: 2 }],
    [0, undefined, "set", { _tag: "Removed", from: Option.none(), to: 0 }],
    [2, 0, "fill", { _tag: "Added", to: 2 }],
    [3, 1, "fill", { _tag: "Changed", from: 1, to: 3 }],
    [1, 3, "fill", { _tag: "Unchanged", to: 3 }],
    [2, undefined, "fill", { _tag: "AtLeast", to: 2 }]
  ] as const)("asked %s with %s in the cart, %s", (quantity, inCart, mode, expected) => {
    assert.deepStrictEqual(effectOf(quantity, inCart, mode), expected)
  })

  it("reads a change with no mode as one that sets", () => {
    assert.deepStrictEqual(effectOf(1, 3), { _tag: "Changed", from: 3, to: 1 })
  })

  it("adds up a product filled twice, and keeps the last amount when setting", () => {
    const items = [
      { productId: tea, quantity: 1 },
      { productId: tea, quantity: 2 }
    ] as const
    const to = (mode: "fill" | "set") =>
      Option.getOrThrow(proposedLines({ items, mode }, catalogue(teaAt(0)))).map((line) => line.effect.to)

    assert.deepStrictEqual(to("fill"), [3])
    assert.deepStrictEqual(to("set"), [2])
  })

  it("names every product or none", () => {
    const items = [
      { productId: tea, quantity: 1 },
      { productId: salt, quantity: 1 }
    ] as const

    assert.isTrue(Option.isNone(proposedLines({ items }, catalogue(teaAt()))))
  })

  it("does not tell a removal that filling would not do", () => {
    const items = [{ productId: tea, quantity: 0 }] as const

    assert.isTrue(Option.isNone(proposedLines({ items, mode: "fill" }, catalogue(teaAt()))))
    assert.isTrue(Option.isSome(proposedLines({ items, mode: "set" }, catalogue(teaAt()))))
  })
})

describe("what a line costs", () => {
  const cost = (quantity: number, overrides: Partial<ProductOffer> = {}) =>
    Option.getOrThrow(lineCost(offer(overrides), quantity)).kopiykas

  it("counts pieces by the pack price and weight by the kilogram, to the kopiyka", () => {
    assert.strictEqual(cost(3, { price: 33.33 }), 9999)
    assert.strictEqual(cost(0.5, { weighted: true, price: 320 }), 16_000)
    assert.strictEqual(cost(0.125, { weighted: true, price: 99.9 }), 1249)
    // 0.1 + 0.2 kilograms stays exact.
    assert.strictEqual(cost(0.1 + 0.2, { weighted: true, price: 10 }), 300)
  })

  it("takes a price for every unit from the count on", () => {
    const specialPrices = [{ price: 40, count: 3, type: "from" }]

    assert.strictEqual(cost(2, { specialPrices }), 9000)
    assert.strictEqual(cost(3, { specialPrices }), 12_000)
    assert.strictEqual(
      cost(2, { weighted: true, price: 100, specialPrices: [{ price: 80, count: 2, type: "from" }] }),
      16_000
    )
  })

  it("prices one unit in each count lower, and no weight that way", () => {
    const specialPrices = [{ price: 1, count: 3, type: "every" }]

    assert.strictEqual(cost(7, { specialPrices }), 5 * 4500 + 2 * 100)
    assert.strictEqual(cost(3, { weighted: true, specialPrices }), 13_500)
  })

  it("ignores a bundle it does not know and one that would cost more", () => {
    assert.strictEqual(cost(2, { specialPrices: [{ price: 1, count: 1, type: "mystery" }] }), 9000)
    assert.strictEqual(cost(2, { specialPrices: [{ price: 99, count: 1, type: "from" }] }), 9000)
  })

  it("has no figure without a price", () => {
    assert.isTrue(Option.isNone(lineCost(offer({ price: 0 }), 1)))
  })
})

describe("the estimate", () => {
  it("sums what stays in the cart, and counts what has no price", () => {
    const lines = Option.getOrThrow(
      proposedLines(
        {
          items: [
            { productId: tea, quantity: 2 },
            { productId: salt, quantity: 1 }
          ]
        },
        catalogue(teaAt(1), { productId: salt, title: "Salt" })
      )
    )
    const removed = Option.getOrThrow(proposedLines({ items: [{ productId: tea, quantity: 0 }] }, catalogue(teaAt(2))))

    assert.deepStrictEqual(cartEstimate(lines), { kopiykas: 9000, priced: 1, unpriced: 1 })
    assert.deepStrictEqual(cartEstimate(removed), { kopiykas: 0, priced: 0, unpriced: 0 })
  })
})
