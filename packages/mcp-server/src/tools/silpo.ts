import { type Cart, type CartDiff, diffCart, packSize, SilpoProductId, ToolCard } from "@refood/domain"
import { type CartProductMeta, SilpoClient, SilpoProduct, SilpoProductDetails, type SilpoSession } from "@refood/silpo"
import { Effect, Option, Schema } from "effect"
import { type CallContext, defineTool, encoded, untrusted } from "../Tool.ts"

const Quantity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))

const cartLines = (cart: ReadonlyMap<SilpoProductId, number>) =>
  Array.from(cart, ([productId, quantity]) => ({ productId, quantity }))

/**
 * What an interrupted sync changed, read from the cart. If the cart cannot be read, every planned
 * change is recorded instead: undo only restores a product that still holds the recorded quantity,
 * so a write that never landed is left alone.
 */
const landedChanges = (
  session: SilpoSession,
  before: Cart,
  wanted: ReadonlyMap<SilpoProductId, number>
): Effect.Effect<CartDiff> =>
  session.readCart.pipe(
    Effect.timeout("10 seconds"),
    Effect.map((after) => diffCart(before, after).filter((change) => wanted.has(change.productId))),
    Effect.catch((error) =>
      Effect.logWarning("interrupted cart sync not verified").pipe(
        Effect.annotateLogs({ errorTag: error._tag }),
        Effect.as(diffCart(before, new Map([...before, ...wanted])))
      )
    )
  )

/** A product as the chef is given it. */
const ListedProduct = Schema.Struct({
  ...SilpoProduct.fields,
  packSize: Schema.optionalKey(Schema.Struct({ quantity: Schema.Finite, unit: Schema.Literals(["g", "ml", "piece"]) }))
})

/** A packed product with what one pack holds read out of its label, for the chef's arithmetic. */
const withPackSize = <A extends { readonly weighted: boolean; readonly displayRatio: string | null }>(product: A) =>
  Option.match(
    product.weighted ? Option.none() : Option.flatMap(Option.fromNullishOr(product.displayRatio), packSize),
    {
      onNone: () => product,
      onSome: (pack) => ({ ...product, packSize: pack })
    }
  )

/** Said beside search results when they are for another slot than the cart's. */
const slotNote =
  "The cart's delivery slot has passed. These prices and stock are for the next possible delivery, and the Member has to choose a new slot in Silpo before ordering."

/** How many product names are remembered for cart cards. */
const remembered = 1000

/**
 * The names and units of products Silpo has answered with, so a cart card can say what changed
 * without asking again. Catalogue names are public, and the oldest is forgotten first.
 */
const makeProductNames = () => {
  const names = new Map<SilpoProductId, { readonly title: string; readonly unit: "kg" | "pcs" }>()
  return {
    see: (products: readonly { readonly id: SilpoProductId; readonly title: string; readonly weighted: boolean }[]) =>
      Effect.sync(() => {
        for (const { id, title, weighted } of products) {
          names.delete(id)
          // A weighed product's cart quantity is in kilograms, any other's in pieces or packs.
          names.set(id, { title, unit: weighted ? "kg" : "pcs" })
        }
        for (const id of [...names.keys()].slice(0, Math.max(0, names.size - remembered))) {
          names.delete(id)
        }
      }),
    named: (changed: CartDiff) => changed.map((change) => ({ ...change, ...names.get(change.productId) }))
  }
}

/**
 * The safe part of Silpo. Everything goes through `packages/silpo`'s default-deny allowlist, which
 * has no checkout, order, payment, bonus, address, slot, profile or family method (ADR 0004).
 */
export const silpoTools = Effect.gen(function* () {
  const silpo = yield* SilpoClient
  const actor = ({ memberId, householdId }: CallContext) => ({ memberId, householdId })
  const names = makeProductNames()

  return [
    defineTool({
      name: "silpo_search_products",
      description:
        "Searches Silpo's products at the active cart's branch. Returns id, title, slug, price, displayPrice, displayRatio, weighted, step, stock, inStock, companyId, branchId and, where the label says it, packSize (what one pack holds, in g, ml or piece). When weighted=true, step and cart quantity are ALWAYS in kilograms (even if displayRatio says 100г). A result with slotNote holds the products under products.",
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
            Effect.tap(({ found }) => names.see(found)),
            Effect.flatMap(({ found: products, slotPassed }) =>
              Effect.map(encoded(Schema.Array(ListedProduct), products.map(withPackSize)), (data) =>
                untrusted(
                  // Nothing found has nothing to do with the slot, so it carries no note.
                  slotPassed && products.length > 0 ? { slotNote, products: data } : data,
                  ...(products.length === 0
                    ? []
                    : [
                        ToolCard.cases.Products.make({
                          query,
                          products: products.map(({ id, ...product }) => ({ productId: id, ...product }))
                        })
                      ])
                )
              )
            )
          )
    }),
    defineTool({
      name: "silpo_get_product_details",
      description:
        "Reads detailed attributes and nutrition for a Silpo product by its slug from silpo_search_products. Never guess a slug. When hasOfferAtBranch=false, the product is unavailable at the active branch and must not be added to the cart.",
      input: Schema.Struct({
        slug: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(500))
      }),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: ({ slug }, context) =>
        silpo
          .withSession(actor(context), (session) => session.productDetails(slug))
          .pipe(
            Effect.tap((details) => names.see([details])),
            Effect.flatMap((details) => encoded(SilpoProductDetails, details)),
            Effect.map(untrusted)
          )
    }),
    defineTool({
      name: "silpo_get_cart",
      description: "The products and quantities in the active Silpo cart.",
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
      description:
        "Sets quantities of products in the Silpo cart (0 removes one). For weighted=true products, quantity MUST be in kilograms in multiples of step (e.g. 0.5 for 500 g). Pass companyId and branchId from silpo_search_products when adding new products. Never exceed stock. Nothing is ever ordered.",
      input: Schema.Struct({
        items: Schema.NonEmptyArray(
          Schema.Struct({
            productId: SilpoProductId,
            quantity: Quantity,
            companyId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
            branchId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100)))
          })
        ).check(Schema.isMaxLength(100))
      }),
      scopes: ["silpo:cart"],
      readOnly: false,
      risk: "mayDestroy",
      run: ({ items }, context) =>
        silpo.withSession(actor(context), (session) =>
          Effect.gen(function* () {
            const wanted = new Map(items.map((item) => [item.productId, item.quantity]))
            const meta = new Map<SilpoProductId, CartProductMeta>()
            for (const item of items) {
              if (item.companyId !== undefined || item.branchId !== undefined) {
                meta.set(item.productId, {
                  ...(item.companyId === undefined ? {} : { companyId: item.companyId }),
                  ...(item.branchId === undefined ? {} : { branchId: item.branchId })
                })
              }
            }
            const cart = yield* session.readCart
            if ([...wanted].some(([productId, quantity]) => quantity < (cart.get(productId) ?? 0))) {
              yield* context.authorize([], "destructive")
            }
            // The write stays interruptible, so its timeouts fire. Recording what took effect does not,
            // and a sync cut off part way (the client went away) reads the cart to find out.
            const record = (changed: CartDiff) => context.recordCart(session.connectionId, changed)
            const result = yield* context.change(
              Effect.uninterruptibleMask((restore) =>
                restore(session.applyCartChanges(wanted, meta)).pipe(
                  Effect.onInterrupt(() => Effect.flatMap(landedChanges(session, cart, wanted), record)),
                  Effect.tap((applied) => record(applied.changed))
                )
              )
            )
            const diff = names.named(result.changed)
            return untrusted(
              {
                changed: result.changed.map((change) => ({ ...change })),
                notApplied: [...result.notApplied],
                verified: result.verified
              },
              ...(diff.length === 0 ? [] : [ToolCard.cases.CartChange.make({ diff })])
            )
          })
        )
    })
  ]
})
