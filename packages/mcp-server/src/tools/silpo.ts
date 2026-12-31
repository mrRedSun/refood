import { SilpoProductId } from "@refood/domain"
import { SilpoClient, SilpoProduct } from "@refood/silpo"
import { Effect, Schema } from "effect"
import { type CallContext, defineTool, encoded, untrusted } from "../Tool.ts"

const Quantity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))

const cartLines = (cart: ReadonlyMap<SilpoProductId, number>) =>
  Array.from(cart, ([productId, quantity]) => ({ productId, quantity }))

/**
 * The safe part of Silpo. Everything goes through `packages/silpo`'s default-deny allowlist, which
 * has no checkout, order, payment, bonus, address, slot, profile or family method (ADR 0004).
 */
export const silpoTools = Effect.gen(function* () {
  const silpo = yield* SilpoClient
  const actor = ({ memberId, householdId }: CallContext) => ({ memberId, householdId })

  return [
    defineTool({
      name: "silpo_search_products",
      description: "Searches Silpo's products.",
      input: Schema.Struct({
        query: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })))
      }),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: ({ query, limit }, context) =>
        silpo
          .withSession(actor(context), (session) => session.searchProducts(query, limit ?? 10))
          .pipe(
            Effect.flatMap((products) => encoded(Schema.Array(SilpoProduct), products)),
            Effect.map(untrusted)
          )
    }),
    defineTool({
      name: "silpo_get_cart",
      description: "The products and quantities in the Silpo cart.",
      input: Schema.Struct({}),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: (_input, context) =>
        silpo
          .withSession(actor(context), (session) => session.readCart)
          .pipe(Effect.map((cart) => untrusted(cartLines(cart))))
    }),
    defineTool({
      name: "silpo_sync_cart",
      description: "Sets quantities of products in the Silpo cart (0 removes one). Nothing is ever ordered.",
      input: Schema.Struct({
        items: Schema.NonEmptyArray(Schema.Struct({ productId: SilpoProductId, quantity: Quantity })).check(
          Schema.isMaxLength(100)
        )
      }),
      scopes: ["silpo:cart"],
      readOnly: false,
      risk: "mayDestroy",
      run: ({ items }, context) =>
        silpo.withSession(actor(context), (session) =>
          Effect.gen(function* () {
            const wanted = new Map(items.map((item) => [item.productId, item.quantity]))
            const cart = yield* session.readCart
            if ([...wanted].some(([productId, quantity]) => quantity < (cart.get(productId) ?? 0))) {
              yield* context.authorize([], "destructive")
            }
            // The write stays interruptible, so its timeouts fire. Recording what took effect does not.
            const result = yield* context.change(
              Effect.uninterruptibleMask((restore) =>
                Effect.tap(restore(session.applyCartChanges(wanted)), (applied) =>
                  context.recordCart(session.connectionId, applied.changed)
                )
              )
            )
            return untrusted({
              changed: result.changed.map((change) => ({ ...change })),
              notApplied: [...result.notApplied],
              verified: result.verified
            })
          })
        )
    })
  ]
})
