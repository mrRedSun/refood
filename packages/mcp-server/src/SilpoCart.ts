import {
  type AgentCheckpointId,
  type AggregateVersion,
  type CartLine,
  cartQuantity,
  CartUndo,
  CheckpointNotFound,
  clipText,
  inCartFirst,
  isUnaskedCured,
  type ItemMatch,
  type LineSearch,
  ProductMatcher,
  ServiceCause,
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
  silpoCause,
  type SilpoProduct,
  type SilpoSession,
  type SilpoSessionError
} from "@refood/silpo"
import { Effect, Option } from "effect"
import { readList, readListAt } from "./Planning.ts"
import { PlanningStore } from "./PlanningStore.ts"

// Filling a Silpo cart from a ShoppingList. It reaches Silpo only through `SilpoClient`'s closed
// set of methods (ADR 0004), none of which can check out or spend anything.

/** The most lines one match searches for, which is also the most one sync writes. */
const maxMatched = 100
const resultsPerQuery = 8
/** The most products of one line that are judged and offered. */
const candidatesPerItem = 12

/** Turns `packages/silpo`'s failures into the ones that cross HTTP and MCP. */
const silpoFailure = <A, R>(effect: Effect.Effect<A, SilpoAccessError | SilpoSessionError, R>) =>
  effect.pipe(
    Effect.catchTags({
      SilpoNotConnected: () => Effect.fail(new SilpoCartRefused({ reason: "NotConnected" })),
      SilpoReauthorizationRequired: () => Effect.fail(new SilpoCartRefused({ reason: "ReauthorizationRequired" })),
      SilpoNoActiveCart: () => Effect.fail(new SilpoCartRefused({ reason: "NoActiveCart" })),
      SilpoToolChanged: () => Effect.fail(new SilpoCartDown({ failure: ServiceCause.cases.Refused.make({}) })),
      SilpoUnavailable: (error) => Effect.fail(new SilpoCartDown({ failure: silpoCause(error) })),
      // Queries are clipped and quantities bounded before the call, so this is a bug.
      SilpoInvalidInput: (error) => Effect.die(error)
    })
  )

/** What one line is searched with, and whether the model said so. */
type Searching =
  | { readonly _tag: "Words"; readonly queries: readonly string[]; readonly gramsPerPiece: Option.Option<number> }
  /** Nothing is bought for the line. */
  | { readonly _tag: "Nothing" }
  /** The line's own name, as written: what there is without the model. */
  | { readonly _tag: "Name"; readonly queries: readonly string[] }

const clipQuery = (query: string): string => clipText(query, 200, { measure: "utf16" })

const searchingFor = (item: ShoppingListItem, search: Option.Option<LineSearch>): Searching =>
  Option.match(search, {
    onNone: (): Searching => ({ _tag: "Name", queries: [clipQuery(item.name)] }),
    onSome: ({ gramsPerPiece, queries }): Searching =>
      queries.length === 0 ? { _tag: "Nothing" } : { _tag: "Words", queries: queries.map(clipQuery), gramsPerPiece }
  })

const queriesOf = (searching: Searching): readonly string[] => (searching._tag === "Nothing" ? [] : searching.queries)

/** How long the cart may take to read before it counts as unknown. */
const cartPatience = "5 seconds"

/**
 * The products the cart holds, which matching prefers. A cart that cannot be read is treated as
 * holding none: the suggestions are then what they would be without it.
 */
const heldProducts = (readCart: SilpoSession["readCart"]): Effect.Effect<ReadonlySet<SilpoProductId>> =>
  readCart.pipe(
    Effect.timeout(cartPatience),
    Effect.map((cart) => new Set(cart.keys())),
    Effect.catch((error) =>
      Effect.logWarning("Cart not read for matching").pipe(
        Effect.annotateLogs({ errorTag: error._tag }),
        Effect.as(new Set<SilpoProductId>())
      )
    )
  )

/**
 * Each query's answers in turn, one product from each, so no query crowds out the others, without
 * those `dropped`. The first few are kept, and any further one that the cart holds.
 */
const merged = (
  answers: readonly (readonly SilpoProduct[])[],
  dropped: (product: SilpoProduct) => boolean,
  held: ReadonlySet<SilpoProductId>
): readonly SilpoProduct[] => {
  const products = new Map<SilpoProductId, SilpoProduct>()
  const longest = Math.max(0, ...answers.map((answer) => answer.length))
  for (let rank = 0; rank < longest; rank += 1) {
    for (const answer of answers) {
      const product = answer[rank]
      if (product !== undefined && !dropped(product)) products.set(product.id, product)
    }
  }
  return [...products.values()].filter((product, rank) => rank < candidatesPerItem || held.has(product.id))
}

const offered = (product: SilpoProduct) => ({
  title: product.title,
  size: product.weighted ? "by weight" : (product.displayRatio ?? product.unit)
})

interface Line {
  readonly item: ShoppingListItem
  readonly searching: Searching
  readonly products: readonly SilpoProduct[]
}

/**
 * One line's answer. `fitting` holds the products judged to be what the line asks for, best first,
 * or none when nothing judged them; then nothing is suggested. Among those that fit, what the cart
 * already holds and the shop still has comes first.
 */
const matchOf = (
  { item, products, searching }: Line,
  fitting: Option.Option<readonly number[]>,
  slotPassed: boolean,
  held: ReadonlySet<SilpoProductId>
): ItemMatch => {
  const judged = Option.map(fitting, (positions) =>
    inCartFirst(
      positions.flatMap((position) => Option.toArray(Option.fromUndefinedOr(products[position]))),
      (product) => product.inStock && held.has(product.id)
    )
  )
  const shown = Option.getOrElse(judged, () => products)
  const gramsPerPiece = searching._tag === "Words" ? searching.gramsPerPiece : Option.none<number>()
  const best = Option.flatMap(judged, (chosen) => Option.fromUndefinedOr(chosen.find((product) => product.inStock)))
  return {
    itemId: item.id,
    ...(slotPassed && shown.length > 0 ? { slotPassed } : {}),
    ...(Option.isNone(judged) && products.length > 0 ? { unjudged: true } : {}),
    ...(searching._tag === "Nothing" ? { notShopped: true } : {}),
    ...Option.match(gramsPerPiece, { onNone: () => ({}), onSome: (grams) => ({ gramsPerPiece: grams }) }),
    candidates: shown.map((product) => ({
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
    suggestion: Option.map(best, (product) => ({
      productId: product.id,
      quantity: cartQuantity([item.amount], product, Option.getOrUndefined(gramsPerPiece)),
      substituted: product.id !== shown[0]?.id
    }))
  }
}

/** Which of each line's products are what it asks for; none for every line the model cannot judge. */
const judgements = Effect.fnUntraced(function* (lines: readonly Line[]) {
  const matcher = yield* ProductMatcher
  // Only answers to the model's own words are judged: without the words the model is not there.
  const asked = lines.filter((line) => line.searching._tag === "Words" && line.products.length > 0)
  const answers = yield* matcher
    .judge(
      asked.map(({ item, products }) => ({
        line: { name: item.name, amount: item.amount },
        products: products.map(offered)
      }))
    )
    .pipe(Effect.catchTag("ProductMatcherUnavailable", () => Effect.succeed([])))
  const byItem = new Map(asked.map(({ item }, index) => [item.id, answers[index] ?? Option.none()]))
  return lines.map((line) =>
    line.products.length === 0 ? Option.some<readonly number[]>([]) : (byItem.get(line.item.id) ?? Option.none())
  )
})

/**
 * What the shop offers for each line. The model names what to search for and judges what came back
 * (`ProductMatcher`). Without it each line is searched by its name and nothing is suggested. The
 * cart is read alongside, so that what it holds is suggested before another brand of the same.
 */
export const matchItems = Effect.fn("SilpoCart.matchItems")(function* (
  items: readonly ShoppingListItem[],
  shop: Pick<SilpoSession, "readCart" | "searchProductsBatch">
): Effect.fn.Return<readonly ItemMatch[], SilpoSessionError, ProductMatcher> {
  const matcher = yield* ProductMatcher
  const searching = Effect.gen(function* () {
    const searches = yield* matcher
      .searches(items.map(({ amount, name }) => ({ name, amount })))
      .pipe(Effect.catchTag("ProductMatcherUnavailable", () => Effect.succeed([])))
    const wanted = items.map((item, index) => ({
      item,
      searching: searchingFor(item, searches[index] ?? Option.none())
    }))
    const queries = [...new Set(wanted.flatMap((line) => queriesOf(line.searching)))]
    const { found, slotPassed } =
      queries.length === 0
        ? { found: [], slotPassed: false }
        : yield* shop.searchProductsBatch(queries, resultsPerQuery)
    return { wanted, slotPassed, answers: new Map(queries.map((query, index) => [query, found[index] ?? []])) }
  })
  const [held, { answers, slotPassed, wanted }] = yield* Effect.all([heldProducts(shop.readCart), searching], {
    concurrency: 2
  })
  const lines = wanted.map((line) => ({
    ...line,
    // Without the model the Member chooses, so then everything found is offered.
    products: merged(
      queriesOf(line.searching).map((query) => answers.get(query) ?? []),
      (product) => line.searching._tag === "Words" && isUnaskedCured(line.item.name, product.title),
      held
    )
  }))
  const fitting = yield* judgements(lines)
  return lines.map((line, index) => matchOf(line, fitting[index] ?? Option.none(), slotPassed, held))
})

/** Current Silpo products and prices for every line still to buy. Changes nothing. */
export const matchList = Effect.fn("SilpoCart.matchList")(function* (id: ShoppingListId) {
  const store = yield* PlanningStore
  const silpo = yield* SilpoClient
  const list = yield* readList(id)
  const pending = list.items.filter((item) => !item.checked).slice(0, maxMatched)
  if (pending.length === 0) return []
  // Asked inside the session, so a Member without a cart costs no model call.
  return yield* silpoFailure(silpo.withSession(store.actor, (session) => matchItems(pending, session)))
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
