import { assert, describe, it } from "@effect/vitest"
import { SilpoProductId } from "@refood/domain"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { applyCartChanges } from "../src/CartSync.ts"
import type { SilpoTools } from "../src/Tools.ts"

/** Tools over an in-memory cart whose writes take a second each. */
const slowTools = (cart: Map<SilpoProductId, number>): SilpoTools => {
  const set = (productId: SilpoProductId, quantity: number) =>
    Effect.sleep("1 second").pipe(Effect.andThen(Effect.sync(() => void cart.set(productId, quantity))))
  return {
    usable: new Set(["addCartItem"]),
    searchProducts: () => Effect.succeed([]),
    productDetails: () => Effect.die("not used"),
    readCart: Effect.sync(() => new Map(cart)),
    addCartItem: set,
    updateCartItem: set,
    removeCartItem: (productId) => Effect.sync(() => void cart.delete(productId))
  }
}

describe("applying a cart change", () => {
  it.effect("does not leave the cart half changed when the caller is cancelled between writes", () =>
    Effect.gen(function* () {
      const cart = new Map<SilpoProductId, number>()
      const wanted = new Map([
        [SilpoProductId.make("p-dill"), 1],
        [SilpoProductId.make("p-beet"), 2]
      ])
      const caller = yield* Effect.forkChild(applyCartChanges(slowTools(cart), wanted))
      yield* TestClock.adjust("500 millis")
      const cancel = yield* Effect.forkChild(Fiber.interrupt(caller))
      yield* TestClock.adjust("3 seconds")
      yield* Fiber.join(cancel)
      assert.deepStrictEqual(cart, wanted)
    })
  )
})
