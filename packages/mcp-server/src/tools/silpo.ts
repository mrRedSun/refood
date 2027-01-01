import { type Cart, type CartDiff, diffCart, packSize, SilpoProductId, ToolCard } from "@refood/domain"
import {
  type CartProductMeta,
  SilpoClient,
  type SilpoProduct,
  SilpoProductDetails,
  type SilpoSession,
  SilpoSpecialPrice
} from "@refood/silpo"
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

const PackSize = Schema.Struct({ quantity: Schema.Finite, unit: Schema.Literals(["g", "ml", "piece"]) })

/**
 * A product as a search answers it: short, since every later step of a turn reads it again. Company,
 * branch and what only a screen shows stay out.
 */
const Offer = Schema.Struct({
  id: SilpoProductId,
  title: Schema.String,
  /** Per kilogram when `weighted`, else per pack or piece. */
  price: Schema.Finite,
  /** The package label of a product sold by the pack. */
  size: Schema.optionalKey(Schema.String),
  weighted: Schema.optionalKey(Schema.Literal(true)),
  /** Absent when the cart takes it one at a time. */
  step: Schema.optionalKey(Schema.Finite),
  stock: Schema.Finite,
  inStock: Schema.optionalKey(Schema.Literal(false)),
  /** The price before a discount. */
  oldPrice: Schema.optionalKey(Schema.Finite),
  specialPrices: Schema.optionalKey(Schema.Array(SilpoSpecialPrice)),
  packSize: Schema.optionalKey(PackSize),
  /** What silpo_get_product_details takes; given when one product was searched. */
  slug: Schema.optionalKey(Schema.String)
})
type Offer = typeof Offer.Type

const SearchResults = Schema.Array(Schema.Struct({ query: Schema.String, offers: Schema.Array(Offer) }))

const offerOf = (product: SilpoProduct, withSlug: boolean): Offer => {
  const size = product.weighted ? null : product.displayRatio
  const pack = size === null ? Option.none() : packSize(size)
  return {
    id: product.id,
    title: product.title,
    price: product.price,
    ...(size === null ? {} : { size }),
    ...(product.weighted ? { weighted: true as const } : {}),
    ...(product.weighted || product.step !== 1 ? { step: product.step } : {}),
    stock: product.stock,
    ...(product.inStock ? {} : { inStock: false as const }),
    ...(product.oldPrice !== null && product.oldPrice > product.price ? { oldPrice: product.oldPrice } : {}),
    ...(product.specialPrices === null || product.specialPrices.length === 0
      ? {}
      : { specialPrices: product.specialPrices }),
    ...Option.match(pack, { onNone: () => ({}), onSome: (value) => ({ packSize: value }) }),
    ...(withSlug ? { slug: product.slug } : {})
  }
}

/** Said beside search results when they are for another slot than the cart's. */
const slotNote =
  "The cart's delivery slot has passed. These prices and stock are for the next possible delivery, and the Member has to choose a new slot in Silpo before ordering."

/** The most products searched for at once, which is what Silpo takes in one request. */
const maxQueries = 30
/** Few by default: thirty queries of ten products would crowd out the rest of the turn. */
const offersPerQuery = 4

/** How many products of Silpo's answers are remembered. */
const remembered = 3000

interface Seen {
  readonly title: string
  /** A weighed product's cart quantity is in kilograms, any other's in pieces or packs. */
  readonly unit: "kg" | "pcs"
  readonly meta: CartProductMeta
}

/**
 * What Silpo has answered each Member with, so a cart card can name what changed and a cart write
 * needs no company or branch from the model. Which branch offers a product differs between carts, so
 * one Member's answers are never used for another's. The oldest is forgotten first.
 */
const makeSeenProducts = () => {
  const seen = new Map<string, Seen>()
  const key = (memberId: CallContext["memberId"], productId: SilpoProductId) => `${memberId} ${productId}`
  const find = (memberId: CallContext["memberId"], productId: SilpoProductId) =>
    Option.fromUndefinedOr(seen.get(key(memberId, productId)))
  return {
    see: (memberId: CallContext["memberId"], products: readonly SilpoProduct[]) =>
      Effect.sync(() => {
        for (const { branchId, companyId, id, title, weighted } of products) {
          const entry = key(memberId, id)
          seen.delete(entry)
          seen.set(entry, {
            title,
            unit: weighted ? "kg" : "pcs",
            meta: { ...(companyId === null ? {} : { companyId }), ...(branchId === null ? {} : { branchId }) }
          })
        }
        for (const entry of [...seen.keys()].slice(0, Math.max(0, seen.size - remembered))) {
          seen.delete(entry)
        }
      }),
    find,
    named: (memberId: CallContext["memberId"], changed: CartDiff) =>
      changed.map((change) => ({
        ...change,
        ...Option.match(find(memberId, change.productId), {
          onNone: () => ({}),
          onSome: ({ title, unit }) => ({ title, unit })
        })
      }))
  }
}

type CartItems = readonly {
  readonly productId: SilpoProductId
  readonly quantity: number
  readonly companyId?: string
  readonly branchId?: string
}[]

/**
 * What a filling call asks for: one product named twice adds up, and only what raises the cart is
 * kept. `keptMore` is what the cart already holds more of, which filling leaves as it is.
 */
const filling = (cart: Cart, items: CartItems) => {
  const asked = items.reduce(
    (sums, { productId, quantity }) => sums.set(productId, (sums.get(productId) ?? 0) + quantity),
    new Map<SilpoProductId, number>()
  )
  const wanted = new Map([...asked].filter(([productId, quantity]) => quantity > (cart.get(productId) ?? 0)))
  const keptMore = [...asked].flatMap(([productId, quantity]) => {
    const inCart = cart.get(productId) ?? 0
    return quantity < inCart ? [{ productId, inCart, asked: quantity }] : []
  })
  return { wanted, keptMore }
}

/**
 * The safe part of Silpo. Everything goes through `packages/silpo`'s default-deny allowlist, which
 * has no checkout, order, payment, bonus, address, slot, profile or family method (ADR 0004).
 */
export const silpoTools = Effect.gen(function* () {
  const silpo = yield* SilpoClient
  const actor = ({ memberId, householdId }: CallContext) => ({ memberId, householdId })
  const products = makeSeenProducts()

  return [
    defineTool({
      name: "silpo_search_products",
      description:
        "Searches Silpo's products at the active cart's branch for up to 30 queries in one call: ask for everything at once. Each query is answered with a few offers: id, title, price, size (the package label), stock, and, where they apply, packSize (what one pack holds, in g, ml or piece), inStock=false, oldPrice, specialPrices and, for one query alone, slug. When weighted=true, price is per kilogram and step and cart quantity are ALWAYS in kilograms. An offer without step is taken one at a time. slotNote says the prices are for another delivery than the cart's.",
      input: Schema.Struct({
        queries: Schema.NonEmptyArray(Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200))).check(
          Schema.isMaxLength(maxQueries)
        ),
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })))
      }),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: (input, context) => {
        const queries = [...new Set(input.queries)]
        return silpo
          .withSession(actor(context), (session) => session.searchProductsBatch(queries, input.limit ?? offersPerQuery))
          .pipe(
            Effect.tap(({ found }) => products.see(context.memberId, found.flat())),
            Effect.flatMap(({ found, slotPassed }) => {
              const answered = queries.map((query, index) => ({ query, products: found[index] ?? [] }))
              const results = answered.map((answer) => ({
                query: answer.query,
                offers: answer.products.map((product) => offerOf(product, queries.length === 1))
              }))
              const hits = answered.filter((answer) => answer.products.length > 0)
              return Effect.map(encoded(SearchResults, results), (data) =>
                untrusted(
                  // Nothing found has nothing to do with the slot, so it carries no note.
                  slotPassed && hits.length > 0 ? { slotNote, results: data } : { results: data },
                  ...hits.map(({ products: shown, query }) =>
                    ToolCard.cases.Products.make({
                      query,
                      products: shown.map((product) => {
                        const { id, ...shownProduct } = product
                        return { productId: id, ...shownProduct }
                      })
                    })
                  )
                )
              )
            })
          )
      }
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
            Effect.tap((details) => products.see(context.memberId, [details])),
            Effect.flatMap((details) => encoded(SilpoProductDetails, details)),
            Effect.map(untrusted)
          )
    }),
    defineTool({
      name: "silpo_get_cart",
      description: "The products and quantities in the active Silpo cart, with the title where Silpo has named it.",
      input: Schema.Struct({}),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: (_input, context) =>
        silpo
          .withSession(actor(context), (session) => session.readCart)
          .pipe(
            Effect.map((cart) =>
              untrusted(
                cartLines(cart).map((line) => ({
                  ...line,
                  ...Option.match(products.find(context.memberId, line.productId), {
                    onNone: () => ({}),
                    onSome: ({ title }) => ({ title })
                  })
                }))
              )
            )
          )
    }),
    defineTool({
      name: "silpo_sync_cart",
      description:
        'Puts products into the Silpo cart. By default (mode "fill") it only raises: each product ends with the larger of what the cart holds and what is asked, nothing is lowered or removed, one product named twice adds up, and keptMore lists what the cart already held more of. Use mode "set" only when the Member asks to lower or remove something: it sets each quantity exactly, and 0 removes. For weighted=true products quantity MUST be in kilograms in multiples of step (e.g. 0.5 for 500 g). Never exceed stock. Send up to 100 products at once. Nothing is ever ordered.',
      input: Schema.Struct({
        items: Schema.NonEmptyArray(
          Schema.Struct({
            productId: SilpoProductId,
            quantity: Quantity,
            /** Only for a product no search of this server has answered with. */
            companyId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
            branchId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100)))
          })
        ).check(Schema.isMaxLength(100)),
        mode: Schema.optionalKey(Schema.Literals(["fill", "set"]))
      }),
      scopes: ["silpo:cart"],
      readOnly: false,
      proposable: true,
      heldAfterPhoto: true,
      risk: "mayDestroy",
      run: ({ items, mode = "fill" }, context) =>
        silpo.withSession(actor(context), (session) =>
          Effect.gen(function* () {
            const meta = new Map<SilpoProductId, CartProductMeta>()
            for (const item of items) {
              const known = Option.match(products.find(context.memberId, item.productId), {
                onNone: () => ({}),
                onSome: (seen) => seen.meta
              })
              const given = {
                ...known,
                ...(item.companyId === undefined ? {} : { companyId: item.companyId }),
                ...(item.branchId === undefined ? {} : { branchId: item.branchId })
              }
              if (Object.keys(given).length > 0) {
                meta.set(item.productId, given)
              }
            }
            const cart = yield* session.readCart
            const { keptMore, wanted } =
              mode === "fill"
                ? filling(cart, items)
                : { wanted: new Map(items.map((item) => [item.productId, item.quantity])), keptMore: [] }
            if ([...wanted].some(([productId, quantity]) => quantity < (cart.get(productId) ?? 0))) {
              yield* context.authorize([], "destructive")
            }
            // The write stays interruptible, so its timeouts fire. Recording what took effect does not,
            // and a sync cut off part way (the client went away) reads the cart to find out.
            const record = (changed: CartDiff) => context.recordCart(session.connectionId, changed)
            const result =
              wanted.size === 0
                ? { changed: [], notApplied: [], verified: true }
                : yield* context.change(
                    Effect.uninterruptibleMask((restore) =>
                      restore(session.applyCartChanges(wanted, meta, mode === "fill" ? "atLeast" : "exact")).pipe(
                        Effect.onInterrupt(() => Effect.flatMap(landedChanges(session, cart, wanted), record)),
                        Effect.tap((applied) => record(applied.changed))
                      )
                    )
                  )
            const diff = products.named(context.memberId, result.changed)
            return untrusted(
              {
                changed: result.changed.map(({ from, productId, to }) => ({ productId, from, to })),
                notApplied: [...result.notApplied],
                verified: result.verified,
                ...(keptMore.length === 0 ? {} : { keptMore })
              },
              ...(diff.length === 0 ? [] : [ToolCard.cases.CartChange.make({ diff })])
            )
          })
        )
    })
  ]
})

/**
 * The Silpo tools over sessions the caller makes up, for an evaluation or a test that must not reach
 * Silpo or anyone's account.
 */
export const silpoToolsWith = (withSession: SilpoClient["Service"]["withSession"]) => {
  const unused = () => Effect.die("A made-up Silpo only opens sessions")
  return Effect.provideService(silpoTools, SilpoClient, {
    withSession,
    startAuthorization: unused,
    completeAuthorization: unused,
    cartConnection: unused,
    setShared: unused,
    disconnect: unused,
    reencryptTokens: unused
  })
}
