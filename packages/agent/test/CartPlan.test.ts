import { assert, describe, it } from "@effect/vitest"
import { McpTools } from "@refood/mcp-server"
import { Effect, Schema } from "effect"
import { cartId, expectedLowering, filledCart, foods, madeUpKitchen, weekStart } from "./support/madeUpKitchen.ts"
import { madeUpShop, madeUpSilpoSurface } from "./support/madeUpSilpo.ts"
import { owner } from "./fakes.ts"

const Answer = Schema.Struct({
  data: Schema.Struct({
    lowerWith: Schema.Struct({
      mode: Schema.Literal("set"),
      items: Schema.Array(Schema.Struct({ productId: Schema.String, quantity: Schema.Finite }))
    }),
    surplus: Schema.Array(Schema.Unknown),
    enough: Schema.Array(Schema.Unknown),
    unnamed: Schema.optionalKey(Schema.Array(Schema.Unknown))
  })
})

const compare = { from: weekStart, to: "2027-01-10" }

describe("the cart against a week's plan", () => {
  it.effect("is the plan's sums less the Pantry, for a cart nothing searched since a restart", () => {
    const shop = madeUpShop()
    for (const [id, quantity] of filledCart) shop.cart.set(id, quantity)
    return Effect.gen(function* () {
      const tools = yield* McpTools
      yield* tools.turn(owner, (turn) =>
        Effect.gen(function* () {
          const result = yield* turn.call("silpo_compare_cart_with_plan", compare)
          const { data } = yield* Schema.decodeUnknownEffect(Answer)(result.content)

          assert.deepStrictEqual(
            new Map(data.lowerWith.items.map((item) => [item.productId, item.quantity])),
            new Map<string, number>(expectedLowering)
          )
          assert.strictEqual(data.surplus.length, 18)
          assert.strictEqual(data.enough.length, foods.length - 18)
          assert.isUndefined(data.unnamed)
          const [names] = result.cards
          assert.strictEqual(names?._tag === "CartNames" ? names.products.length : 0, foods.length)

          // Reading untrusted text, the turn cannot lower the cart without the Member's tap.
          const lowered = yield* turn.call("silpo_sync_cart", data.lowerWith)
          assert.isTrue(lowered.isError)
          assert.deepStrictEqual(shop.cart, new Map(filledCart))
        })
      )
    }).pipe(Effect.provide(madeUpSilpoSurface(shop, madeUpKitchen())))
  })

  it.effect("says a line nothing can name is there", () => {
    const shop = madeUpShop()
    const stranger = cartId(900)
    shop.cart.set(stranger, 1)
    return Effect.gen(function* () {
      const tools = yield* McpTools
      yield* tools.turn(owner, (turn) =>
        Effect.gen(function* () {
          const result = yield* turn.call("silpo_get_cart", {})
          assert.include(JSON.stringify(result.content), `{"productId":"${stranger}","quantity":1,"unnamed":true}`)
        })
      )
    }).pipe(Effect.provide(madeUpSilpoSurface(shop, madeUpKitchen())))
  })
})
