import {
  addDays,
  type Cart,
  type CartDiff,
  type CartProductFacts,
  compareCartWithPlan,
  diffCart,
  IsoDate,
  packSize,
  offerOfCandidate,
  type ProductOffer,
  SilpoProductId,
  ToolCard
} from "@refood/domain"
import {
  type CartProductMeta,
  type SilpoCartEntry,
  SilpoClient,
  type SilpoProduct,
  SilpoProductDetails,
  type SilpoSession,
  SilpoSpecialPrice
} from "@refood/silpo"
import { Effect, Option, Schema } from "effect"
import { ProposalUnnamed } from "../Errors.ts"
import { type CallContext, defineTool, encoded, untrusted } from "../Tool.ts"
import { cartReport } from "./cartReport.ts"
import { plannedNeeds } from "./planning.ts"

const Quantity = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))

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
  /** The pack label of a product sold by the pack. */
  readonly size: string | null
  readonly step: number
  readonly meta: CartProductMeta
  readonly offer: ProductOffer
}

/** What Silpo said of a product that a Member is shown before a change. Absent fields stay absent. */
const shownOffer = ({
  displayRatio,
  image,
  inStock,
  oldPrice,
  price,
  specialPrices,
  stock,
  weighted
}: SilpoProduct): ProductOffer => ({
  weighted,
  price,
  inStock,
  stock,
  ...(oldPrice !== null && oldPrice > price ? { oldPrice } : {}),
  ...(specialPrices === null || specialPrices.length === 0 ? {} : { specialPrices }),
  ...(weighted || displayRatio === null ? {} : { size: displayRatio }),
  ...(image === null ? {} : { image })
})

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
        for (const product of products) {
          const { branchId, companyId, displayRatio, id, step, title, weighted } = product
          const entry = key(memberId, id)
          seen.delete(entry)
          seen.set(entry, {
            title,
            unit: weighted ? "kg" : "pcs",
            size: weighted ? null : displayRatio,
            step,
            meta: { ...(companyId === null ? {} : { companyId }), ...(branchId === null ? {} : { branchId }) },
            offer: shownOffer(product)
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

/** Up to this many article codes are looked up at once, as many as Silpo takes in one search. */
const lookedUpAtOnce = maxQueries

const factsOf = (
  title: string,
  unit: "kg" | "pcs",
  size: string | null,
  step: number | undefined
): CartProductFacts => ({
  title,
  unit,
  size: size === null ? Option.none() : packSize(size),
  step: unit === "kg" ? Option.fromUndefinedOr(step) : Option.none()
})

/**
 * Every line of the cart with what is known of its product: from this server's searches, then from
 * the products the Member's chats have shown, then by the article code the cart gives, and last the
 * bare name the cart gives. A line none of these names stays, without facts.
 */
const namedLines = (
  products: ReturnType<typeof makeSeenProducts>,
  context: CallContext,
  session: SilpoSession,
  entries: readonly SilpoCartEntry[]
) =>
  Effect.gen(function* () {
    const unseen = () => entries.filter(({ productId }) => Option.isNone(products.find(context.memberId, productId)))
    const shown = new Map(
      (yield* context.repositories.products.shownTo(
        context.memberId,
        unseen().map(({ productId }) => productId)
      )).map((product) => [product.productId, product])
    )
    const codes = unseen().flatMap(({ code, productId }) =>
      code === undefined || shown.has(productId) ? [] : [String(code)]
    )
    for (let from = 0; from < codes.length; from += lookedUpAtOnce) {
      // A lookup that fails leaves its lines unnamed; the cart is still read.
      yield* session.searchProductsBatch(codes.slice(from, from + lookedUpAtOnce), offersPerQuery).pipe(
        Effect.flatMap(({ found }) => products.see(context.memberId, found.flat())),
        Effect.catch((error) =>
          Effect.logWarning("cart lines not looked up").pipe(Effect.annotateLogs({ errorTag: error._tag }))
        )
      )
    }
    return entries.map(({ productId, quantity, title }) => {
      const offer = Option.orElse(
        Option.map(products.find(context.memberId, productId), (found) => found.offer),
        () => Option.map(Option.fromUndefinedOr(shown.get(productId)), offerOfCandidate)
      )
      const seen = Option.map(products.find(context.memberId, productId), (found) =>
        factsOf(found.title, found.unit, found.size, found.step)
      )
      const carded = Option.map(Option.fromUndefinedOr(shown.get(productId)), (card) =>
        factsOf(card.title, card.weighted === true ? "kg" : "pcs", card.displayRatio ?? null, card.step)
      )
      const known = Option.orElse(
        Option.orElse(seen, () => carded),
        () =>
          Option.map(Option.fromUndefinedOr(title), (name): CartProductFacts => ({
            title: name,
            unit: "unknown",
            size: Option.none(),
            step: Option.none()
          }))
      )
      return { productId, quantity, known, offer }
    })
  })

/** The names a confirm button uses for the cart's lines, kept with the chat. */
const namesCard = (lines: Effect.Success<ReturnType<typeof namedLines>>) => {
  const named = lines.flatMap(({ known, productId }) =>
    Option.toArray(Option.map(known, ({ title }) => ({ productId, title })))
  )
  return named.length === 0 ? [] : [ToolCard.cases.CartNames.make({ products: named })]
}

/**
 * Every product of a cart change that waits for a tap, by name, with what Silpo said of it and what
 * the cart holds of it now. The cards of the searches that found them may never be shown, so this is
 * kept with the proposal.
 */
const proposedProducts = (
  products: ReturnType<typeof makeSeenProducts>,
  context: CallContext,
  session: SilpoSession,
  items: CartItems
) =>
  Effect.gen(function* () {
    // A cart that cannot be read still leaves what was searched for and shown.
    const cart = yield* session.readCartLines.pipe(
      Effect.map(Option.some),
      Effect.catch((error) =>
        Effect.logWarning("cart not read for a proposal").pipe(
          Effect.annotateLogs({ errorTag: error._tag }),
          Effect.as(Option.none<readonly SilpoCartEntry[]>())
        )
      )
    )
    const inCart = Option.map(cart, (entries) => new Map(entries.map((entry) => [entry.productId, entry])))
    const entryOf = (productId: SilpoProductId) =>
      Option.getOrUndefined(Option.flatMap(inCart, (entries) => Option.fromUndefinedOr(entries.get(productId))))
    const asked = [...new Set(items.map(({ productId }) => productId))]
    const lines = yield* namedLines(
      products,
      context,
      session,
      asked.map((productId) => ({ ...entryOf(productId), productId, quantity: entryOf(productId)?.quantity ?? 0 }))
    )
    const unnamed = lines.flatMap(({ known, productId }) => (Option.isNone(known) ? [productId] : []))
    return yield* unnamed.length > 0
      ? Effect.fail(new ProposalUnnamed({ productIds: unnamed }))
      : Effect.succeed({
          cards: namesCard(lines),
          cart: {
            products: lines.flatMap(({ known, offer, productId, quantity }) =>
              Option.toArray(
                Option.map(known, ({ title }) => ({
                  productId,
                  title,
                  ...(Option.isSome(offer) ? { offer: offer.value } : {}),
                  ...(Option.isSome(cart) ? { inCart: quantity } : {})
                }))
              )
            )
          }
        })
  })

/** The most days one comparison covers. */
const longestRange = 31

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
      description:
        "Every product in the active Silpo cart with its quantity, title, unit (kg or pcs) and pack size. A line that cannot be named says unnamed=true: tell the Member about it, never pass over it.",
      input: Schema.Struct({}),
      scopes: ["silpo:cart"],
      readOnly: true,
      run: (_input, context) =>
        silpo.withSession(actor(context), (session) =>
          Effect.gen(function* () {
            const lines = yield* namedLines(products, context, session, yield* session.readCartLines)
            return untrusted(
              lines.map(({ known, productId, quantity }) => ({
                productId,
                quantity,
                ...Option.match(known, {
                  onNone: () => ({ unnamed: true }),
                  onSome: ({ size, title, unit }) => ({
                    title,
                    ...(unit === "unknown" ? {} : { unit }),
                    ...Option.match(size, {
                      onNone: () => ({}),
                      onSome: (pack) => ({ packSize: `${String(pack.quantity)} ${pack.unit}` })
                    })
                  })
                })
              })),
              ...namesCard(lines)
            )
          })
        )
    }),
    defineTool({
      name: "silpo_compare_cart_with_plan",
      description:
        "Compares the Silpo cart with what the meals planned from `from` to `to` need, at the planned servings, less the Pantry, and does all the adding up. missing: nothing in the cart, search for it. tooLittle: shortBy, and raiseWith to send to silpo_sync_cart. surplus: more than needed, and lowerWith to send to silpo_sync_cart, which takes out only the surplus. amountAtHomeUnknown and maybeAtHome are for the Member to check. notMatchedToThePlan lists cart products not recognised as a food of the plan: when one is such a food, call again with `matches` naming it (food as the plan names it; an empty string for a product wrongly matched), before calling that food missing. Never compare or add amounts yourself.",
      input: Schema.Struct({
        from: IsoDate,
        to: IsoDate,
        matches: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({ productId: SilpoProductId, food: Schema.String.check(Schema.isMaxLength(200)) })
          ).check(Schema.isMaxLength(100))
        )
      }),
      scopes: ["silpo:cart", "plan:read"],
      readOnly: true,
      run: ({ from, matches = [], to }, context) =>
        Effect.gen(function* () {
          const last = addDays(from, longestRange - 1)
          const until = to < last ? to : last
          const { items: needs, missingRecipes } = yield* plannedNeeds(context, from, until)
          const pantry = yield* context.repositories.pantry.list
          const lines = yield* silpo.withSession(actor(context), (session) =>
            Effect.flatMap(session.readCartLines, (entries) => namedLines(products, context, session, entries))
          )
          const compared = compareCartWithPlan(
            needs,
            pantry,
            lines,
            new Map(matches.map(({ food, productId }) => [productId, food]))
          )
          return untrusted(
            {
              from,
              to: until,
              ...(missingRecipes.length === 0 ? {} : { mealsWithDeletedRecipes: missingRecipes.length }),
              ...cartReport(compared)
            },
            ...namesCard(lines)
          )
        })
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
      proposal: ({ items }, context) =>
        silpo.withSession(actor(context), (session) => proposedProducts(products, context, session, items)),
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
