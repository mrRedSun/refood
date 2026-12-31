import { assert, describe, it } from "@effect/vitest"
import { SilpoProductId } from "@refood/domain"
import { Effect, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"
import { applyCartChanges, undoCartChanges } from "../src/CartSync.ts"
import { cartOfSnapshot, type SilpoCartLine, type SilpoCartSnapshot, type SilpoTools } from "../src/Tools.ts"
import {
  BRANCH_ID,
  CART_ID,
  COMPANY_ID,
  lineIdOf,
  PRODUCT_BEET,
  PRODUCT_BREAD,
  PRODUCT_DILL,
  PRODUCT_MILK,
  TIMESLOT_END,
  TIMESLOT_START
} from "./support/FakeSilpo.ts"

const p = (id: string) => SilpoProductId.make(id)

/** Tools over an in-memory cart whose writes take a second each. */
const slowTools = (
  lines: Map<SilpoProductId, SilpoCartLine>,
  options: {
    readonly defaultCompanyId?: string
    readonly updates?: { id: string; quantity: number; comment?: string }[]
  } = {}
): SilpoTools => {
  let serial = 50
  const snapshot = (): SilpoCartSnapshot => ({
    shoppingCartId: CART_ID,
    context: Option.some({
      branchId: BRANCH_ID,
      deliveryType: "DeliveryHome",
      timeslotStart: TIMESLOT_START,
      timeslotEnd: TIMESLOT_END
    }),
    defaultCompanyId: options.defaultCompanyId ?? COMPANY_ID,
    lines: new Map(lines)
  })
  return {
    usable: new Set(["getMyCart", "readCart", "addCartItem", "updateCartItem", "removeCartItem"]),
    searchProducts: () => Effect.succeed({ found: [], slotPassed: false }),
    searchProductsBatch: (queries) => Effect.succeed({ found: queries.map(() => []), slotPassed: false }),
    productDetails: () => Effect.die("not used"),
    readCartSnapshot: Effect.sync(snapshot),
    readCartById: () => Effect.sync(snapshot),
    readCart: Effect.sync(() => cartOfSnapshot(snapshot())),
    addCartItems: (_cartId, items) =>
      Effect.sleep("1 second").pipe(
        Effect.andThen(
          Effect.sync(() => {
            for (const item of items) {
              lines.set(item.productId, {
                id: lineIdOf(serial++),
                productId: item.productId,
                companyId: item.companyId,
                branchId: item.branchId,
                quantity: item.quantity,
                comment: item.comment
              })
            }
          })
        )
      ),
    updateCartItems: (_cartId, items) =>
      Effect.sleep("1 second").pipe(
        Effect.andThen(
          Effect.sync(() => {
            for (const item of items) {
              options.updates?.push(item)
              const existing = [...lines.values()].find((line) => line.id === item.id)
              if (existing !== undefined) {
                lines.set(existing.productId, { ...existing, quantity: item.quantity, comment: item.comment })
              }
            }
          })
        )
      ),
    removeCartItems: (_cartId, items) =>
      Effect.sleep("1 second").pipe(
        Effect.andThen(
          Effect.sync(() => {
            for (const item of items) {
              const existing = [...lines.values()].find((line) => line.id === item.id)
              if (existing !== undefined) lines.delete(existing.productId)
            }
          })
        )
      ),
    cachedProductMeta: () => undefined
  }
}

describe("applying a cart change", () => {
  it.effect("does not leave the cart half changed when the caller is cancelled between write batches", () =>
    Effect.gen(function* () {
      const lines = new Map<SilpoProductId, SilpoCartLine>([
        [
          p(PRODUCT_BREAD),
          {
            id: lineIdOf(1),
            productId: p(PRODUCT_BREAD),
            companyId: COMPANY_ID,
            branchId: BRANCH_ID,
            quantity: 1,
            comment: undefined
          }
        ]
      ])
      const wanted = new Map([
        [p(PRODUCT_BREAD), 0],
        [p(PRODUCT_DILL), 1],
        [p(PRODUCT_BEET), 0.7]
      ])
      const caller = yield* Effect.forkChild(applyCartChanges(slowTools(lines), wanted))
      yield* TestClock.adjust("500 millis")
      const cancel = yield* Effect.forkChild(Fiber.interrupt(caller))
      yield* TestClock.adjust("3 seconds")
      yield* Fiber.join(cancel)
      assert.deepStrictEqual(
        new Map([...lines].map(([id, line]) => [id, line.quantity])),
        new Map([
          [p(PRODUCT_DILL), 1],
          [p(PRODUCT_BEET), 0.7]
        ])
      )
    })
  )

  it.effect("preserves existing line comments when updating quantities", () =>
    Effect.gen(function* () {
      const updates: { id: string; quantity: number; comment?: string }[] = []
      const lines = new Map<SilpoProductId, SilpoCartLine>([
        [
          p(PRODUCT_MILK),
          {
            id: lineIdOf(1),
            productId: p(PRODUCT_MILK),
            companyId: COMPANY_ID,
            branchId: BRANCH_ID,
            quantity: 1,
            comment: "свіжіше, будь ласка"
          }
        ]
      ])
      const tools = slowTools(lines, { updates })
      const fiber = yield* Effect.forkChild(applyCartChanges(tools, new Map([[p(PRODUCT_MILK), 3]])))
      yield* TestClock.adjust("2 seconds")
      const result = yield* Fiber.join(fiber)
      assert.isTrue(result.verified)
      assert.deepStrictEqual(updates, [{ id: lineIdOf(1), quantity: 3, comment: "свіжіше, будь ласка" }])
      assert.strictEqual(lines.get(p(PRODUCT_MILK))?.comment, "свіжіше, будь ласка")
    })
  )

  it.effect("reports a removed item without companyId as notRestored on undo instead of failing", () =>
    Effect.gen(function* () {
      const lines = new Map<SilpoProductId, SilpoCartLine>()
      const tools: SilpoTools = {
        ...slowTools(lines),
        readCartSnapshot: Effect.succeed({
          shoppingCartId: CART_ID,
          context: Option.some({
            branchId: BRANCH_ID,
            deliveryType: "DeliveryHome",
            timeslotStart: TIMESLOT_START,
            timeslotEnd: TIMESLOT_END
          }),
          defaultCompanyId: undefined,
          lines: new Map()
        })
      }
      const undone = yield* undoCartChanges(tools, [{ productId: p(PRODUCT_BREAD), from: 2, to: 0 }])
      assert.deepStrictEqual(undone.restored, [])
      assert.deepStrictEqual(undone.notRestored, [p(PRODUCT_BREAD)])
      assert.isTrue(undone.verified)
    })
  )
})

describe("adding to a cart from a list", () => {
  const holding = (quantity: number) =>
    new Map<SilpoProductId, SilpoCartLine>(
      quantity === 0
        ? []
        : [
            [
              p(PRODUCT_MILK),
              {
                id: lineIdOf(1),
                productId: p(PRODUCT_MILK),
                companyId: COMPANY_ID,
                branchId: BRANCH_ID,
                quantity,
                comment: undefined
              }
            ]
          ]
    )

  for (const [inCart, listed, ends] of [
    [3, 2, 3],
    [1, 2, 2],
    [0, 2, 2],
    [3, 0, 3]
  ] as const) {
    it.effect(
      `leaves ${String(ends)} of ${String(inCart)} in the cart and ${String(listed)} listed, and undoes it`,
      () =>
        Effect.gen(function* () {
          const lines = holding(inCart)
          const tools = slowTools(lines)
          const adding = yield* Effect.forkChild(
            applyCartChanges(tools, new Map([[p(PRODUCT_MILK), listed]]), undefined, "atLeast")
          )
          yield* TestClock.adjust("5 seconds")
          const added = yield* Fiber.join(adding)
          assert.strictEqual(lines.get(p(PRODUCT_MILK))?.quantity ?? 0, ends)
          assert.deepStrictEqual(
            added.changed.map(({ from, to }) => [from, to]),
            inCart === ends ? [] : [[inCart, ends]]
          )
          assert.deepStrictEqual(added.notApplied, [])

          const undoing = yield* Effect.forkChild(undoCartChanges(tools, added.changed))
          yield* TestClock.adjust("5 seconds")
          yield* Fiber.join(undoing)
          assert.strictEqual(lines.get(p(PRODUCT_MILK))?.quantity ?? 0, inCart)
        })
    )
  }
})
