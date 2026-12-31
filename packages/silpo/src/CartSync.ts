import { type Cart, type CartChange, type CartDiff, diffCart, planCartUndo, type SilpoProductId } from "@refood/domain"
import { Effect, Option, Schedule } from "effect"
import { SilpoInvalidInput, SilpoToolChanged } from "./Errors.ts"
import {
  type AddCartProduct,
  cartOfSnapshot,
  type CartProductMeta,
  isSilpoUuid,
  type RemoveCartProduct,
  type SilpoCartSnapshot,
  type SilpoTools,
  type ToolError,
  type UpdateCartProduct
} from "./Tools.ts"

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

/** Reads are idempotent, so the read that reconciles the writes may be tried again. */
const rereadCart = (tools: SilpoTools, shoppingCartId: string): Effect.Effect<SilpoCartSnapshot, ToolError> =>
  tools.readCartById(shoppingCartId).pipe(
    Effect.retry({
      while: (error) => error._tag === "SilpoUnavailable",
      schedule: Schedule.spaced("500 millis"),
      times: 2
    })
  )

const enrichChange = (
  change: CartChange,
  before: SilpoCartSnapshot,
  after: SilpoCartSnapshot | undefined,
  addMeta: ReadonlyMap<SilpoProductId, CartProductMeta>
): CartChange => {
  const afterLine = after?.lines.get(change.productId)
  const beforeLine = before.lines.get(change.productId)
  const added = addMeta.get(change.productId)
  const companyId = afterLine?.companyId ?? beforeLine?.companyId ?? added?.companyId ?? change.companyId
  const branchId = afterLine?.branchId ?? beforeLine?.branchId ?? added?.branchId ?? change.branchId
  return {
    productId: change.productId,
    from: change.from,
    to: change.to,
    ...(companyId === undefined ? {} : { companyId }),
    ...(branchId === undefined ? {} : { branchId })
  }
}

/**
 * Applies `planned` against the cart snapshot it was computed from. All removes go in one batched
 * call, all updates in one batched call (preserving existing line comments), and all adds in one
 * batched call — sequential, never parallel, respecting Silpo's IP rate limits. Each write batch is
 * attempted once, with no retry: a write that failed in transit may still have happened, so the
 * cart is read again via `silpo_get_shopping_cart_by_id` and the difference that read shows is the
 * answer. Nothing is written unless every write tool it needs passed its pin.
 *
 * It cannot be interrupted, so a cancelled caller does not leave the cart half changed; every write
 * and read keeps its own timeout.
 */
const applyPlanned = (
  tools: SilpoTools,
  before: SilpoCartSnapshot,
  planned: CartDiff,
  meta: ReadonlyMap<SilpoProductId, CartProductMeta> | undefined,
  options: { readonly skipUnresolvableAdds: boolean }
): Effect.Effect<CartChangeResult, ToolError> =>
  Effect.gen(function* () {
    if (planned.length === 0) {
      return { changed: [], notApplied: [], verified: true }
    }
    const removes: CartChange[] = []
    const updates: CartChange[] = []
    const adds: CartChange[] = []
    for (const change of planned) {
      if (change.from === 0) adds.push(change)
      else if (change.to === 0) removes.push(change)
      else updates.push(change)
    }

    if (removes.length > 0 && !tools.usable.has("removeCartItem")) {
      yield* Effect.fail(new SilpoToolChanged({ tool: "removeCartItem" }))
    }
    if (updates.length > 0 && !tools.usable.has("updateCartItem")) {
      yield* Effect.fail(new SilpoToolChanged({ tool: "updateCartItem" }))
    }
    if (adds.length > 0 && !tools.usable.has("addCartItem")) {
      yield* Effect.fail(new SilpoToolChanged({ tool: "addCartItem" }))
    }

    const defaultBranchId = Option.map(before.context, (ctx) => ctx.branchId).pipe(Option.getOrUndefined)
    const addMeta = new Map<SilpoProductId, CartProductMeta>()
    const resolvedAdds: { readonly change: CartChange; readonly payload: AddCartProduct }[] = []

    for (const change of adds) {
      const hint = meta?.get(change.productId)
      const cached = tools.cachedProductMeta(change.productId)
      const companyId = hint?.companyId ?? change.companyId ?? cached?.companyId ?? before.defaultCompanyId
      const branchId = hint?.branchId ?? change.branchId ?? cached?.branchId ?? defaultBranchId
      if (
        !isSilpoUuid(change.productId) ||
        companyId === undefined ||
        !isSilpoUuid(companyId) ||
        branchId === undefined ||
        !isSilpoUuid(branchId)
      ) {
        if (options.skipUnresolvableAdds) continue
        yield* Effect.fail(new SilpoInvalidInput({ tool: "addCartItem" }))
      } else {
        addMeta.set(change.productId, { companyId, branchId })
        resolvedAdds.push({
          change,
          payload: { productId: change.productId, companyId, branchId, quantity: change.to }
        })
      }
    }

    const removePayloads: RemoveCartProduct[] = []
    for (const change of removes) {
      const line = before.lines.get(change.productId)
      if (line !== undefined) removePayloads.push({ id: line.id })
    }

    const updatePayloads: UpdateCartProduct[] = []
    for (const change of updates) {
      const line = before.lines.get(change.productId)
      if (line !== undefined) {
        updatePayloads.push({
          id: line.id,
          quantity: change.to,
          ...(line.comment === undefined ? {} : { comment: line.comment })
        })
      }
    }

    const accepted: CartChange[] = []

    // Remove first to free cart line slots before adding new products.
    if (removePayloads.length > 0) {
      const outcome = yield* Effect.result(tools.removeCartItems(before.shoppingCartId, removePayloads))
      if (outcome._tag === "Success") accepted.push(...removes)
    }
    if (updatePayloads.length > 0) {
      const outcome = yield* Effect.result(tools.updateCartItems(before.shoppingCartId, updatePayloads))
      if (outcome._tag === "Success") accepted.push(...updates)
    }
    if (resolvedAdds.length > 0) {
      const outcome = yield* Effect.result(
        tools.addCartItems(
          before.shoppingCartId,
          resolvedAdds.map((entry) => entry.payload)
        )
      )
      if (outcome._tag === "Success") accepted.push(...resolvedAdds.map((entry) => entry.change))
    }

    const beforeCart = cartOfSnapshot(before)
    const products = new Set(planned.map((change) => change.productId))
    const after = yield* Effect.result(rereadCart(tools, before.shoppingCartId))
    if (after._tag === "Failure") {
      const acceptedIds = new Set(accepted.map((change) => change.productId))
      return {
        changed: accepted.map((change) => enrichChange(change, before, undefined, addMeta)),
        notApplied: planned.filter((change) => !acceptedIds.has(change.productId)).map((change) => change.productId),
        verified: false
      }
    }
    const afterCart = cartOfSnapshot(after.success)
    return {
      changed: diffCart(beforeCart, afterCart)
        .filter((change) => products.has(change.productId))
        .map((change) => enrichChange(change, before, after.success, addMeta)),
      notApplied: planned
        .filter((change) => quantityIn(afterCart, change.productId) !== change.to)
        .map((change) => change.productId),
      verified: true
    }
  }).pipe(Effect.uninterruptible)

/**
 * How a wanted quantity is read. `exact` sets it, and 0 removes the line. `atLeast` only raises: the
 * product ends with the larger of the cart's quantity and the wanted one.
 */
export type QuantityMode = "exact" | "atLeast"

const targetQuantity = (mode: QuantityMode, inCart: number, wanted: number): number => {
  switch (mode) {
    case "exact":
      return wanted
    case "atLeast":
      return Math.max(inCart, wanted)
  }
}

/**
 * Brings each product in `wanted` to its quantity, read by `mode`, as one diff against the cart as
 * it is now, and returns what actually changed.
 */
export const applyCartChanges = (
  tools: SilpoTools,
  wanted: ReadonlyMap<SilpoProductId, number>,
  meta?: ReadonlyMap<SilpoProductId, CartProductMeta>,
  mode: QuantityMode = "exact"
): Effect.Effect<CartChangeResult, ToolError> =>
  Effect.gen(function* () {
    // A quantity that is not a finite number would otherwise read as "remove the line".
    if ([...wanted.values()].some((quantity) => !Number.isFinite(quantity) || quantity < 0)) {
      yield* Effect.fail(new SilpoInvalidInput({ tool: "applyCartChanges" }))
    }
    const before = yield* tools.readCartSnapshot
    const beforeCart = cartOfSnapshot(before)
    const target = new Map(beforeCart)
    for (const [productId, asked] of wanted) {
      const quantity = targetQuantity(mode, quantityIn(beforeCart, productId), asked)
      if (quantity > 0) target.set(productId, quantity)
      else target.delete(productId)
    }
    return yield* applyPlanned(tools, before, diffCart(beforeCart, target), meta, { skipUnresolvableAdds: false })
  })

/**
 * Reverses a recorded diff against the cart as it is now. A product the Member changed since is
 * left alone and reported, with any product a write could not restore.
 */
export const undoCartChanges = (tools: SilpoTools, recorded: CartDiff): Effect.Effect<CartUndoResult, ToolError> =>
  Effect.gen(function* () {
    const current = yield* tools.readCartSnapshot
    const plan = planCartUndo(cartOfSnapshot(current), recorded)
    const result = yield* applyPlanned(tools, current, plan.restore, undefined, { skipUnresolvableAdds: true })
    return {
      restored: result.changed,
      notRestored: [...plan.changedSince, ...result.notApplied],
      verified: result.verified
    }
  })
