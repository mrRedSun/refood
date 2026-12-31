import {
  type AgentCheckpointId,
  type AggregateVersion,
  type CartLine,
  CartUndo,
  CheckpointNotFound,
  clipText,
  type ItemMatch,
  type ShoppingListItem,
  ShoppingItemNotFound,
  type ShoppingListId,
  SilpoCartDown,
  SilpoCartRefused,
  type SilpoProductId,
  UndoExpired,
  type UndoView
} from "@refood/domain"
import {
  type CartProductMeta,
  SilpoClient,
  type SilpoAccessError,
  type SilpoProduct,
  type SilpoSessionError
} from "@refood/silpo"
import { Effect, Option } from "effect"
import { readList, readListAt } from "./Planning.ts"
import { PlanningStore } from "./PlanningStore.ts"

// Filling a Silpo cart from a ShoppingList. It reaches Silpo only through `SilpoClient`'s closed
// set of methods (ADR 0004), none of which can check out or spend anything.

/** The most lines one match searches for, which is also the most one sync writes. */
const maxMatched = 100
const candidatesPerItem = 5

/** Turns `packages/silpo`'s failures into the ones that cross HTTP and MCP. */
const silpoFailure = <A, R>(effect: Effect.Effect<A, SilpoAccessError | SilpoSessionError, R>) =>
  effect.pipe(
    Effect.catchTags({
      SilpoNotConnected: () => Effect.fail(new SilpoCartRefused({ reason: "NotConnected" })),
      SilpoReauthorizationRequired: () => Effect.fail(new SilpoCartRefused({ reason: "ReauthorizationRequired" })),
      SilpoNoActiveCart: () => Effect.fail(new SilpoCartRefused({ reason: "NoActiveCart" })),
      SilpoToolChanged: () => Effect.fail(new SilpoCartDown({ reason: "ToolUnavailable" })),
      SilpoUnavailable: () => Effect.fail(new SilpoCartDown({ reason: "Unreachable" })),
      // Queries are clipped and quantities bounded before the call, so this is a bug.
      SilpoInvalidInput: (error) => Effect.die(error)
    })
  )

const round3 = (value: number): number => Number(value.toFixed(3))

/**
 * Suggested cart quantity for one ShoppingList line and one Silpo product.
 *
 * For `weighted: true` products, Silpo expresses both `step` and cart quantities in **kilograms**,
 * regardless of what `displayRatio` shows (e.g. `displayRatio: "100г"`). Requested grams are
 * converted to kilograms and rounded up to a multiple of `step`, capped at available stock.
 */
const suggestedQuantity = (item: ShoppingListItem, product: SilpoProduct): number => {
  const step = product.step > 0 ? product.step : 1
  const amount = Option.getOrUndefined(item.amount)
  let desired = step
  if (product.weighted) {
    if (amount?.unit === "g") desired = amount.quantity / 1000
    else if (amount?.unit === "kg") desired = amount.quantity
  } else if (amount?.unit === "piece") {
    desired = amount.quantity
  }
  const steps = Math.max(1, Math.ceil((desired - 1e-9) / step))
  const rounded = round3(steps * step)
  if (product.stock > 0 && rounded > product.stock) {
    const maxSteps = Math.floor((product.stock + 1e-9) / step)
    return maxSteps >= 1 ? round3(maxSteps * step) : round3(product.stock)
  }
  return rounded
}

const matchOf = (item: ShoppingListItem, products: readonly SilpoProduct[], slotPassed: boolean): ItemMatch => ({
  itemId: item.id,
  ...(slotPassed && products.length > 0 ? { slotPassed } : {}),
  candidates: products.map((product) => ({
    productId: product.id,
    title: product.title,
    price: product.price,
    unit: product.unit,
    inStock: product.inStock,
    slug: product.slug,
    displayPrice: product.displayPrice,
    displayRatio: product.displayRatio,
    weighted: product.weighted,
    step: product.step,
    stock: product.stock,
    companyId: product.companyId,
    branchId: product.branchId
  })),
  suggestion: Option.map(Option.fromNullishOr(products.find((product) => product.inStock)), (product) => ({
    productId: product.id,
    quantity: suggestedQuantity(item, product),
    substituted: product.id !== products[0]?.id
  }))
})

/** Current Silpo products and prices for every line still to buy. Changes nothing. */
export const matchList = Effect.fn("SilpoCart.matchList")(function* (id: ShoppingListId) {
  const store = yield* PlanningStore
  const silpo = yield* SilpoClient
  const list = yield* readList(id)
  const pending = list.items.filter((item) => !item.checked).slice(0, maxMatched)
  if (pending.length === 0) return []
  const queries = pending.map((item) => clipText(item.name, 200, { measure: "utf16" }))
  return yield* silpoFailure(
    silpo.withSession(store.actor, (session) =>
      Effect.map(session.searchProductsBatch(queries, candidatesPerItem), ({ found, slotPassed }) =>
        pending.map((item, index) => matchOf(item, found[index] ?? [], slotPassed))
      )
    )
  )
})

/** The quantity wanted of each product; two lines for one product add up. */
const wantedQuantities = (lines: readonly CartLine[]): ReadonlyMap<SilpoProductId, number> =>
  lines.reduce(
    (wanted, line) => wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + line.quantity),
    new Map<SilpoProductId, number>()
  )

const wantedMeta = (lines: readonly CartLine[]): ReadonlyMap<SilpoProductId, CartProductMeta> => {
  const meta = new Map<SilpoProductId, CartProductMeta>()
  for (const line of lines) {
    if (line.companyId !== undefined || line.branchId !== undefined) {
      meta.set(line.productId, {
        ...(line.companyId === undefined ? {} : { companyId: line.companyId }),
        ...(line.branchId === undefined ? {} : { branchId: line.branchId })
      })
    }
  }
  return meta
}

/**
 * Adds the chosen products to the cart at once, never lowering what it already holds, and records what actually changed in an
 * AgentCheckpoint with the SilpoConnection whose cart it was, so it can be undone.
 */
export const syncList = Effect.fn("SilpoCart.syncList")(function* (
  id: ShoppingListId,
  version: AggregateVersion,
  lines: readonly CartLine[]
) {
  const store = yield* PlanningStore
  const silpo = yield* SilpoClient
  const list = yield* readListAt(id, version)
  if (lines.some((line) => !list.items.some((item) => item.id === line.itemId))) {
    yield* Effect.fail(new ShoppingItemNotFound())
  }
  const { connectionId, result } = yield* silpoFailure(
    silpo.withSession(store.actor, (session) =>
      Effect.map(session.applyCartChanges(wantedQuantities(lines), wantedMeta(lines), "atLeast"), (result) => ({
        connectionId: session.connectionId,
        result
      }))
    )
  )
  const checkpointId =
    result.changed.length === 0
      ? Option.none<AgentCheckpointId>()
      : Option.some(
          yield* store.atomically(
            Effect.gen(function* () {
              const opened = yield* store.checkpoints.open
              yield* Effect.orDie(store.checkpoints.close(opened, Option.some({ connectionId, diff: result.changed })))
              return opened
            })
          )
        )
  return { checkpointId, ...result }
})

/**
 * Undoes a checkpoint. The database part runs once, by compare-and-set; only the call that won it
 * goes on to reverse the cart change, against the cart as it is now.
 */
export const undo = Effect.fn("SilpoCart.undo")(function* (id: AgentCheckpointId) {
  const store = yield* PlanningStore
  const silpo = yield* SilpoClient
  const done = yield* store.checkpoints.undo(id).pipe(
    Effect.catchTags({
      NotFound: () => Effect.fail(new CheckpointNotFound()),
      UndoWindowPassed: () => Effect.fail(new UndoExpired())
    })
  )
  const cart = yield* Effect.transposeOption(
    Option.map(done.cart, ({ connectionId, diff }) =>
      silpo
        .withSession(store.actor, (session) => session.undoCartChanges(diff), connectionId)
        .pipe(
          Effect.map((result) => CartUndo.cases.Reversed.make(result)),
          // The database part has committed, so a cart that can't be reached is reported, not failed.
          Effect.catch(() => Effect.succeed(CartUndo.cases.NotReversed.make({ changes: diff })))
        )
    )
  )
  const view: UndoView = { undoCheckpointId: done.undoCheckpointId, cart }
  return view
})
