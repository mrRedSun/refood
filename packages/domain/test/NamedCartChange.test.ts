import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { namedCartChange, SilpoProductId } from "../src/index.ts"

const tea = SilpoProductId.make("tea")
const salt = SilpoProductId.make("salt")
const titles = new Map([[tea, "Tea"]])

describe("naming a proposed cart change", () => {
  it("names every product with its quantity", () => {
    const named = namedCartChange({ items: [{ productId: tea, quantity: 2 }] }, titles)

    assert.deepStrictEqual(Option.getOrThrow(named), [{ title: "Tea", quantity: 2 }])
  })

  it("names none when one product has no name", () => {
    const items = [
      { productId: tea, quantity: 1 },
      { productId: salt, quantity: 1 }
    ] as const

    assert.isTrue(Option.isNone(namedCartChange({ items }, titles)))
  })

  it("does not tell a removal that filling would not do", () => {
    const items = [{ productId: tea, quantity: 0 }] as const

    assert.isTrue(Option.isNone(namedCartChange({ items, mode: "fill" }, titles)))
    assert.isTrue(Option.isSome(namedCartChange({ items, mode: "set" }, titles)))
  })
})
