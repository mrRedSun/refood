import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { applyCartDiff, type Cart, diffCart, invertCartDiff, planCartUndo, SilpoProductId } from "../src/index.ts"

const id = (value: string): SilpoProductId => SilpoProductId.make(value)
const cart = (entries: Record<string, number>): Cart =>
  new Map(Object.entries(entries).map(([product, quantity]) => [id(product), quantity]))
const asRecord = (value: Cart): Record<string, number> => Object.fromEntries(value)

const ArbitraryCart = Schema.Record(
  Schema.Literals(["milk", "bread", "beet", "dill", "eggs"]),
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
)

describe("cart diffs", () => {
  it.prop("applying diff(a, b) to a gives b, and its inverse restores a", [ArbitraryCart, ArbitraryCart], ([a, b]) => {
    const before = cart(a)
    const after = cart(b)
    const diff = diffCart(before, after)
    const forward = asRecord(applyCartDiff(before, diff))
    const back = asRecord(applyCartDiff(after, invertCartDiff(diff)))
    return (
      JSON.stringify(sorted(forward)) === JSON.stringify(sorted(b)) &&
      JSON.stringify(sorted(back)) === JSON.stringify(sorted(a))
    )
  })

  it("records a removal as a change to zero and applies it by removing the line", () => {
    const diff = diffCart(cart({ milk: 2 }), cart({}))
    assert.deepStrictEqual(diff, [{ productId: id("milk"), from: 2, to: 0 }])
    assert.deepStrictEqual(asRecord(applyCartDiff(cart({ milk: 2 }), diff)), {})
  })
})

describe("planCartUndo", () => {
  it("restores what is unchanged and reports what the Member changed since", () => {
    const recorded = diffCart(cart({ milk: 1 }), cart({ milk: 2, bread: 1 }))
    const plan = planCartUndo(cart({ milk: 2, bread: 3 }), recorded)
    assert.deepStrictEqual(plan.restore, [{ productId: id("milk"), from: 2, to: 1 }])
    assert.deepStrictEqual(plan.changedSince, [id("bread")])
  })
})

function sorted(record: Record<string, number>): [string, number][] {
  return Object.entries(record).sort(([left], [right]) => left.localeCompare(right))
}
