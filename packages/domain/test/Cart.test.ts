import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { applyCartDiff, type Cart, diffCart, invertCartDiff, planCartUndo, SilpoProductId } from "../src/index.ts"

const id = (value: string): SilpoProductId => SilpoProductId.make(value)
const cart = (entries: Record<string, number>): Cart =>
  new Map(Object.entries(entries).map(([product, quantity]) => [id(product), quantity]))
const asRecord = (value: Cart): Record<string, number> => Object.fromEntries(value)

const Quantity = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
/** Carts where any product may be missing, so diffs include additions and removals. */
const ArbitraryCart = Schema.Struct({
  milk: Schema.optionalKey(Quantity),
  bread: Schema.optionalKey(Quantity),
  beet: Schema.optionalKey(Quantity),
  dill: Schema.optionalKey(Quantity),
  eggs: Schema.optionalKey(Quantity)
})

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

  it("preserves companyId and branchId when inverting or planning undo for a removal", () => {
    const recorded = [{ productId: id("milk"), from: 2, to: 0, companyId: "co-1", branchId: "br-1" }]
    assert.deepStrictEqual(invertCartDiff(recorded), [
      { productId: id("milk"), from: 0, to: 2, companyId: "co-1", branchId: "br-1" }
    ])
    const plan = planCartUndo(cart({}), recorded)
    assert.deepStrictEqual(plan.restore, [
      { productId: id("milk"), from: 0, to: 2, companyId: "co-1", branchId: "br-1" }
    ])
    assert.deepStrictEqual(plan.changedSince, [])
  })
})

describe("planCartUndo properties", () => {
  it.prop("on the cart a diff left, restores exactly its inverse", [ArbitraryCart, ArbitraryCart], ([a, b]) => {
    const recorded = diffCart(cart(a), cart(b))
    const plan = planCartUndo(cart(b), recorded)
    return plan.changedSince.length === 0 && JSON.stringify(plan.restore) === JSON.stringify(invertCartDiff(recorded))
  })
})

function sorted(record: Record<string, number>): [string, number][] {
  return Object.entries(record).sort(([left], [right]) => left.localeCompare(right))
}
