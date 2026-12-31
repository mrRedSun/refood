import {
  type AgentCheckpointId,
  type AggregateVersion,
  type CartLine,
  CartUndo,
  CheckpointNotFound,
  clipText,
  type ItemMatch,
  ShoppingItemNotFound,
  type ShoppingListId,
  SilpoCartDown,
  SilpoCartRefused,
  type SilpoProductId,
  UndoExpired,
  type UndoView
} from "@refood/domain"
import { SilpoClient, type SilpoAccessError, type SilpoProduct, type SilpoSessionError } from "@refood/silpo"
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
      SilpoToolChanged: () => Effect.fail(new SilpoCartDown({ reason: "ToolUnavailable" })),
      SilpoUnavailable: () => Effect.fail(new SilpoCartDown({ reason: "Unreachable" })),
      // Queries are clipped and quantities bounded before the call, so this is a bug.
      SilpoInvalidInput: (error) => Effect.die(error)
    })
  )

const matchOf = (itemId: ItemMatch["itemId"], products: readonly SilpoProduct[]): ItemMatch => ({
  itemId,
  candidates: products.map((product) => ({
    productId: product.id,
    title: product.title,
    price: product.price,
    unit: product.unit,
    inStock: product.inStock
  })),
  suggestion: Option.map(Option.fromNullishOr(products.find((product) => product.inStock)), (product) => ({
    productId: product.id,
    // Pack sizes are unknown until Silpo's product schema is recorded, so one of each.
    quantity: 1,
    substituted: product.id !== products[0]?.id
  }))
})

/** Current Silpo products and prices for every line still to buy. Changes nothing. */
export const matchList = Effect.fn("SilpoCart.matchList")(function* (id: ShoppingListId) {
  const store = yield* PlanningStore
  const silpo = yield* SilpoClient
  const list = yield* readList(id)
  const pending = list.items.filter((item) => !item.checked).slice(0, maxMatched)
  return yield* silpoFailure(
    silpo.withSession(store.actor, (session) =>
      Effect.forEach(
        pending,
        (item) =>
          Effect.map(
            session.searchProducts(clipText(item.name, 200, { measure: "utf16" }), candidatesPerItem),
            (products) => matchOf(item.id, products)
          ),
        { concurrency: 4 }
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

/**
 * Applies the chosen products to the cart at once, and records what actually changed in an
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
      Effect.map(session.applyCartChanges(wantedQuantities(lines)), (result) => ({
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
