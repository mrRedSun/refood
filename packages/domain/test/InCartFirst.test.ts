import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { inCartFirst } from "../src/index.ts"

describe("inCartFirst", () => {
  it("moves what the cart holds ahead, each group keeping its order", () => {
    const held = new Set(["b", "d"])
    assert.deepStrictEqual(
      inCartFirst(["a", "b", "c", "d"], (name) => held.has(name)),
      ["b", "d", "a", "c"]
    )
  })

  it.prop("only reorders", [Schema.Array(Schema.Int)], ([numbers]) => {
    const ordered = inCartFirst(numbers, (number) => number % 2 === 0)
    return ordered.toSorted().join() === numbers.toSorted().join()
  })
})
