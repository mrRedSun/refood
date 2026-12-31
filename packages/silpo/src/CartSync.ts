import { type Cart, type CartChange, type CartDiff, diffCart, planCartUndo, type SilpoProductId } from "@refood/domain"
import { Effect, Schedule } from "effect"
import type { ToolMethod } from "./Allowlist.ts"
import { SilpoInvalidInput, SilpoToolChanged } from "./Errors.ts"
import type { SilpoTools, ToolError } from "./Tools.ts"

/**
 * What a cart change did. `changed` is what took effect, read back from the cart, and is what the
 * AgentCheckpoint records. `notApplied` lists the products whose quantity is not what was asked.
 *
 * `verified` is false when the cart could not be read again: `changed` then holds only the writes
 * Silpo acknowledged, unconfirmed. A write whose answer was lost in transit may still have
 * happened, and it is in `notApplied`, not `changed`, so undo will not reverse it. The message the
 * Member sees for an unverified change has to say so, and ask them to check those products in their
 * Silpo cart.
 */
export interface CartChangeResult {
  readonly changed: CartDiff
  readonly notApplied: readonly SilpoProductId[]
  readonly verified: boolean
}

/** What an undo did. `notRestored` includes products the Member changed since, which undo leaves alone. */
export interface CartUndoResult {
  readonly restored: CartDiff
  readonly notRestored: readonly SilpoProductId[]
  readonly verified: boolean
}

const quantityIn = (cart: Cart, productId: SilpoProductId): number => cart.get(productId) ?? 0

type CartWriter = Extract<ToolMethod, "addCartItem" | "updateCartItem" | "removeCartItem">

const writerFor = (change: CartChange): CartWriter =>
  change.from === 0 ? "addCartItem" : change.to === 0 ? "removeCartItem" : "updateCartItem"

const write = (tools: SilpoTools, change: CartChange): Effect.Effect<void, ToolError> => {
  switch (writerFor(change)) {
    case "addCartItem":
      return tools.addCartItem(change.productId, change.to)
    case "removeCartItem":
      return tools.removeCartItem(change.productId)
    case "updateCartItem":
      return tools.updateCartItem(change.productId, change.to)
  }
}

/** Reads are idempotent, so the read that reconciles the writes may be tried again. */
const rereadCart = (tools: SilpoTools): Effect.Effect<Cart, ToolError> =>
  tools.readCart.pipe(
    Effect.retry({
      while: (error) => error._tag === "SilpoUnavailable",
      schedule: Schedule.spaced("500 millis"),
      times: 2
    })
  )

/**
 * Applies `planned` against the cart it was computed from. Each write is attempted once, with no
 * retry: a write that failed in transit may still have happened, so the cart is read again and the
 * difference that read shows is the answer. Nothing is written unless every write tool it needs
 * passed its pin.
 *
 * It cannot be interrupted, so a cancelled caller does not leave the cart half changed; every write
 * and read keeps its own timeout.
 */
const applyPlanned = (tools: SilpoTools, before: Cart, planned: CartDiff): Effect.Effect<CartChangeResult, ToolError> =>
  Effect.gen(function* () {
    for (const change of planned) {
      const method = writerFor(change)
      if (!tools.usable.has(method)) yield* Effect.fail(new SilpoToolChanged({ tool: method }))
    }
    const accepted: CartChange[] = []
    for (const change of planned) {
      const outcome = yield* Effect.result(write(tools, change))
      if (outcome._tag === "Success") accepted.push(change)
    }
    const products = new Set(planned.map((change) => change.productId))
    const after = yield* Effect.result(rereadCart(tools))
    if (after._tag === "Failure") {
      const acceptedIds = new Set(accepted.map((change) => change.productId))
      return {
        changed: accepted,
        notApplied: planned.filter((change) => !acceptedIds.has(change.productId)).map((change) => change.productId),
        verified: false
      }
    }
    return {
      changed: diffCart(before, after.success).filter((change) => products.has(change.productId)),
      notApplied: planned
        .filter((change) => quantityIn(after.success, change.productId) !== change.to)
        .map((change) => change.productId),
      verified: true
    }
  }).pipe(Effect.uninterruptible)

/**
 * Sets each product in `wanted` to its quantity (0 removes it) as one diff against the cart as it
 * is now, and returns what actually changed.
 */
export const applyCartChanges = (
  tools: SilpoTools,
  wanted: ReadonlyMap<SilpoProductId, number>
): Effect.Effect<CartChangeResult, ToolError> =>
  Effect.gen(function* () {
    // A quantity that is not a finite number would otherwise read as "remove the line".
    if ([...wanted.values()].some((quantity) => !Number.isFinite(quantity) || quantity < 0)) {
      yield* Effect.fail(new SilpoInvalidInput({ tool: "applyCartChanges" }))
    }
    const before = yield* tools.readCart
    const target = new Map(before)
    for (const [productId, quantity] of wanted) {
      if (quantity > 0) target.set(productId, quantity)
      else target.delete(productId)
    }
    return yield* applyPlanned(tools, before, diffCart(before, target))
  })

/**
 * Reverses a recorded diff against the cart as it is now. A product the Member changed since is
 * left alone and reported, with any product a write could not restore.
 */
export const undoCartChanges = (tools: SilpoTools, recorded: CartDiff): Effect.Effect<CartUndoResult, ToolError> =>
  Effect.gen(function* () {
    const current = yield* tools.readCart
    const plan = planCartUndo(current, recorded)
    const result = yield* applyPlanned(tools, current, plan.restore)
    return {
      restored: result.changed,
      notRestored: [...plan.changedSince, ...result.notApplied],
      verified: result.verified
    }
  })
