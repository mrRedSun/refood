import { Schema } from "effect"

/** A product id in Silpo's catalogue, as Silpo's MCP tools return it. */
export const SilpoProductId = Schema.NonEmptyString.pipe(Schema.brand("SilpoProductId"))
export type SilpoProductId = typeof SilpoProductId.Type

/**
 * A Silpo cart as refood reads it: each product with a quantity above zero. Weighed products have
 * fractional quantities.
 */
export type Cart = ReadonlyMap<SilpoProductId, number>

/** One product's quantity before and after a change. 0 means the product is not in the cart. */
export const CartChange = Schema.Struct({
  productId: SilpoProductId,
  from: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  to: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Silpo company UUID recorded for re-adding a removed line on undo. */
  companyId: Schema.optionalKey(Schema.NonEmptyString),
  /** Silpo branch UUID recorded for re-adding a removed line on undo. */
  branchId: Schema.optionalKey(Schema.NonEmptyString)
})
export type CartChange = typeof CartChange.Type

/** The changes that turn one cart into another, as recorded in an AgentCheckpoint. */
export const CartDiff = Schema.Array(CartChange)
export type CartDiff = typeof CartDiff.Type

const quantityIn = (cart: Cart, productId: SilpoProductId): number => cart.get(productId) ?? 0

/** The changes from `before` to `after`, one per product whose quantity differs. */
export const diffCart = (before: Cart, after: Cart): CartDiff => {
  const productIds = new Set([...before.keys(), ...after.keys()])
  const changes: CartChange[] = []
  for (const productId of productIds) {
    const from = quantityIn(before, productId)
    const to = quantityIn(after, productId)
    if (from !== to) {
      changes.push({ productId, from, to })
    }
  }
  return changes
}

/** The cart after a diff is applied: each changed product gets its `to` quantity. */
export const applyCartDiff = (cart: Cart, diff: CartDiff): Cart => {
  const next = new Map(cart)
  for (const change of diff) {
    if (change.to === 0) {
      next.delete(change.productId)
    } else {
      next.set(change.productId, change.to)
    }
  }
  return next
}

/** The diff that undoes another. */
export const invertCartDiff = (diff: CartDiff): CartDiff =>
  diff.map((change) => ({ ...change, from: change.to, to: change.from }))

/**
 * How to undo a recorded diff against the cart as it is now. A product is restored only when its
 * quantity is still what the diff left; one the Member changed since is left alone and reported,
 * so undo never overwrites their own edit.
 */
export interface CartUndoPlan {
  readonly restore: CartDiff
  readonly changedSince: readonly SilpoProductId[]
}

export const planCartUndo = (current: Cart, recorded: CartDiff): CartUndoPlan => {
  const restore: CartChange[] = []
  const changedSince: SilpoProductId[] = []
  for (const change of recorded) {
    const now = quantityIn(current, change.productId)
    if (now === change.to) {
      restore.push({ ...change, from: now, to: change.from })
    } else {
      changedSince.push(change.productId)
    }
  }
  return { restore, changedSince }
}
