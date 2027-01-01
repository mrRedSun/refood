import { type Cart, SilpoProductId } from "@refood/domain"
import { DateTime, Effect, Option, Schema } from "effect"
import type { ToolAllowlist, ToolMethod } from "./Allowlist.ts"
import { SilpoInvalidInput, SilpoNoActiveCart, SilpoToolChanged, SilpoUnavailable } from "./Errors.ts"
import type { CallToolResult, McpSession, McpUnauthorized } from "./Mcp.ts"
import { required } from "./Require.ts"
import { searchSlot } from "./Slot.ts"

// One typed method per allowlisted tool, with its own input and output schemas. There is no
// generic call: a tool without a method here cannot be reached.

const Title = Schema.NonEmptyString.check(Schema.isMaxLength(500))
const Quantity = Schema.Finite.check(Schema.isGreaterThan(0))

/** UUID pattern enforced by Silpo's cart tools. */
export const SILPO_UUID_PATTERN =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/

export const SilpoUuid = Schema.String.check(Schema.isPattern(SILPO_UUID_PATTERN))
export const isSilpoUuid = Schema.is(SilpoUuid)

/** Delivery types accepted by `silpo_find_products_batch`. */
export const DELIVERY_TYPES = [
  "Unknown",
  "SelfPickup",
  "DeliveryHome",
  "DeliveryFlat",
  "DeliveryOffice",
  "DeliveryGlovo",
  "DeliveryExpress",
  "DeliveryExpressFood",
  "JustIn",
  "LongDelivery",
  "JustInPost",
  "NovaPoshta",
  "DeliveryExpressByPromise",
  "WideAssortDelivery",
  "B2B",
  "PreOrder"
] as const
const DeliveryType = Schema.Literals(DELIVERY_TYPES)
export type DeliveryType = typeof DeliveryType.Type

const isDeliveryType = Schema.is(DeliveryType)

/**
 * Silpo's `silpo_get_shopping_cart_by_id` specifies that express-by-promise carts must pass
 * `"DeliveryHome"` when searching products or fetching product details.
 */
const searchDeliveryTypeOf = (raw: string): DeliveryType | undefined => {
  if (!isDeliveryType(raw)) return undefined
  return raw === "DeliveryExpressByPromise" ? "DeliveryHome" : raw
}

/** Bundle pricing entry on a Silpo product (`"every"` or `"from"`). */
export const SilpoSpecialPrice = Schema.Struct({
  price: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  count: Schema.Finite.check(Schema.isGreaterThan(0)),
  type: Schema.String.check(Schema.isMaxLength(50))
})
export type SilpoSpecialPrice = typeof SilpoSpecialPrice.Type

/**
 * A product as Silpo describes it. Its text is Silpo's, so callers treat it as data.
 *
 * When `weighted` is true, `step` and cart quantities are ALWAYS in kilograms regardless of what
 * `displayRatio` shows (e.g. `displayRatio: "100г"` is display/pricing context only).
 */
export const SilpoProduct = Schema.Struct({
  id: SilpoProductId,
  title: Title,
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(500)),
  /** Price per 1 cart quantity unit in hryvnias (per 1 kg when `weighted` is true, per pack/piece otherwise). */
  price: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Display price per `displayRatio` (e.g. per 100 g for weighted products; equals `price` for unit products). */
  displayPrice: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  oldPrice: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Unit label for display (`kg` when weighted, otherwise `displayRatio` or `pcs`). */
  unit: Schema.String.check(Schema.isMaxLength(50)),
  /** Silpo's package size or pricing ratio label (e.g. `"400г"`, `"10 шт"`, `"100г"`). */
  displayRatio: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
  /** When true, `step` and cart quantities are ALWAYS in kilograms. */
  weighted: Schema.Boolean,
  /** Minimum cart quantity increment (in kg when `weighted` is true, in units otherwise). */
  step: Schema.Finite.check(Schema.isGreaterThan(0)),
  stock: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  inStock: Schema.Boolean,
  companyId: Schema.NullOr(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
  branchId: Schema.NullOr(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
  image: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000))),
  specialPrices: Schema.NullOr(Schema.Array(SilpoSpecialPrice).check(Schema.isMaxLength(20))),
  externalProductId: Schema.NullOr(Schema.Finite)
})
export type SilpoProduct = typeof SilpoProduct.Type

export const SilpoProductDetails = Schema.Struct({
  ...SilpoProduct.fields,
  /** False means no real offer at the active branch; `inStock` is then forced false and `stock` to 0. */
  hasOfferAtBranch: Schema.Boolean,
  ratio: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
  url: Schema.String.check(Schema.isMaxLength(2_000)),
  images: Schema.Array(Schema.String.check(Schema.isMaxLength(2_000))).check(Schema.isMaxLength(50)),
  attributes: Schema.NullOr(
    Schema.Record(Schema.String, Schema.Union([Schema.String.check(Schema.isMaxLength(5_000)), Schema.Finite]))
  )
})
export type SilpoProductDetails = typeof SilpoProductDetails.Type

/** Company and branch identifiers needed when adding a new product to a Silpo cart. */
export interface CartProductMeta {
  readonly companyId?: string
  readonly branchId?: string
}

/** Active cart branch and delivery slot context required by Silpo's product search and details tools. */
export interface SilpoCartContext {
  readonly branchId: string
  readonly deliveryType: DeliveryType
  readonly timeslotStart: string
  readonly timeslotEnd: string
}

/** What a batch search found, one list per query, and for which delivery. */
export interface SilpoSearch<Found> {
  readonly found: Found
  /** True when the cart's slot has passed, so prices and stock are for the next possible delivery. */
  readonly slotPassed: boolean
}

/** One line currently in the Silpo cart, keeping both `productId` and Silpo's line-item `id`. */
export interface SilpoCartLine {
  /** Silpo's cart line-item UUID (`cart.shipments[].products[].id`), used by update and remove. */
  readonly id: string
  readonly productId: SilpoProductId
  readonly companyId: string | undefined
  readonly branchId: string | undefined
  readonly quantity: number
  /** Current line comment; resent on update so Silpo does not erase it. */
  readonly comment: string | undefined
  /** The product's name and article code, should the cart answer carry them. */
  readonly title?: string | undefined
  readonly code?: number | undefined
}

/** Full cart snapshot read from `silpo_get_my_shopping_cart` + `silpo_get_shopping_cart_by_id`. */
export interface SilpoCartSnapshot {
  readonly shoppingCartId: string
  readonly context: Option.Option<SilpoCartContext>
  readonly defaultCompanyId: string | undefined
  readonly lines: ReadonlyMap<SilpoProductId, SilpoCartLine>
}

/** One product of the cart, with what the cart's own answer says of it. */
export interface SilpoCartEntry {
  readonly productId: SilpoProductId
  readonly quantity: number
  readonly title?: string
  readonly code?: number
}

export interface AddCartProduct {
  readonly productId: SilpoProductId
  readonly companyId: string
  readonly branchId: string
  readonly quantity: number
  readonly comment?: string
}

export interface UpdateCartProduct {
  /** Cart line-item UUID (NOT `productId`). */
  readonly id: string
  readonly quantity: number
  readonly comment?: string
}

export interface RemoveCartProduct {
  /** Cart line-item UUID (NOT `productId`). */
  readonly id: string
}

// ---------------------------------------------------------------------------
// Wire schemas for the 7 allowlisted Silpo MCP tools
// ---------------------------------------------------------------------------

const EmptyInput = Schema.Struct({})

const MyCartOutput = Schema.Struct({
  success: Schema.Boolean,
  shoppingCartId: Schema.NullOr(Schema.String),
  exists: Schema.Boolean
})

const CartByIdInput = Schema.Struct({ shoppingCartId: SilpoUuid })

const RawCartProduct = Schema.Struct({
  id: SilpoUuid,
  productId: SilpoProductId,
  companyId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  branchId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  quantity: Quantity,
  comment: Schema.optionalKey(Schema.NullOr(Schema.String)),
  // Silpo publishes no shape for its cart, so these are read only when they are there.
  title: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  externalProductId: Schema.optionalKey(Schema.NullOr(Schema.Finite))
})

const RawCartShipment = Schema.Struct({
  branchId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  companyId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  products: Schema.optionalKey(Schema.NullOr(Schema.Array(RawCartProduct).check(Schema.isMaxLength(500))))
})

const RawCartTimeslot = Schema.Struct({
  start: Schema.optionalKey(Schema.NullOr(Schema.String)),
  end: Schema.optionalKey(Schema.NullOr(Schema.String))
})

const RawCart = Schema.Struct({
  deliveryType: Schema.optionalKey(Schema.NullOr(Schema.String)),
  companyId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  timeslot: Schema.optionalKey(Schema.NullOr(RawCartTimeslot)),
  shipments: Schema.optionalKey(Schema.NullOr(Schema.Array(RawCartShipment).check(Schema.isMaxLength(50))))
})

/**
 * Only the cart lines and search context are kept. Loyalty balances, checkout links, payment
 * methods and delivery addresses are dropped at the schema boundary (ADR 0004).
 */
const CartByIdOutput = Schema.Struct({
  success: Schema.Boolean,
  cart: RawCart
})

const RawProductFields = {
  id: SilpoProductId,
  name: Title,
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(500)),
  price: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  displayPrice: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  oldPrice: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  stock: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  available: Schema.Boolean,
  image: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000))),
  weighted: Schema.Boolean,
  step: Schema.Finite.check(Schema.isGreaterThan(0)),
  displayRatio: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
  specialPrices: Schema.NullOr(Schema.Array(SilpoSpecialPrice).check(Schema.isMaxLength(20))),
  companyId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
  branchId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
  externalProductId: Schema.NullOr(Schema.Finite)
}
const RawProduct = Schema.Struct(RawProductFields)
type RawProduct = typeof RawProduct.Type

const SearchQuery = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200))
const SearchLimit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
const SlugInput = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(500))

const MAX_BATCH_QUERIES = 30

const BatchSearchInput = Schema.Struct({
  branchId: Schema.NonEmptyString,
  deliveryType: DeliveryType,
  timeslotStart: Schema.NonEmptyString,
  timeslotEnd: Schema.NonEmptyString,
  products: Schema.Array(SearchQuery).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BATCH_QUERIES)),
  limit: Schema.optionalKey(SearchLimit)
})

const BatchSearchOutput = Schema.Struct({
  success: Schema.Boolean,
  summary: Schema.String,
  queries: Schema.Array(
    Schema.Struct({
      query: Schema.String,
      totalFound: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
      products: Schema.Array(RawProduct).check(Schema.isMaxLength(100))
    })
  ).check(Schema.isMaxLength(MAX_BATCH_QUERIES)),
  meta: Schema.Struct({
    totalQueries: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    totalProducts: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    droppedCount: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
  })
})

const DetailsInput = Schema.Struct({
  branchId: Schema.NonEmptyString,
  slug: SlugInput,
  deliveryType: DeliveryType,
  timeslotStart: Schema.NonEmptyString,
  timeslotEnd: Schema.NonEmptyString
})

const DetailsOutput = Schema.Struct({
  success: Schema.Boolean,
  product: Schema.Struct({
    ...RawProductFields,
    hasOfferAtBranch: Schema.Boolean,
    ratio: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
    url: Schema.String.check(Schema.isMaxLength(2_000)),
    images: Schema.Array(Schema.String.check(Schema.isMaxLength(2_000))).check(Schema.isMaxLength(50)),
    attributes: Schema.NullOr(
      Schema.Record(Schema.String, Schema.Union([Schema.String.check(Schema.isMaxLength(5_000)), Schema.Finite]))
    )
  })
})

const AddCartProductsInput = Schema.Struct({
  shoppingCartId: SilpoUuid,
  products: Schema.Array(
    Schema.Struct({
      productId: SilpoUuid,
      companyId: SilpoUuid,
      branchId: SilpoUuid,
      quantity: Quantity,
      comment: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500)))
    })
  ).check(Schema.isMinLength(1), Schema.isMaxLength(100))
})

const UpdateCartProductsInput = Schema.Struct({
  shoppingCartId: SilpoUuid,
  products: Schema.Array(
    Schema.Struct({
      id: SilpoUuid,
      quantity: Quantity,
      comment: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500)))
    })
  ).check(Schema.isMinLength(1), Schema.isMaxLength(100))
})

const RemoveCartProductsInput = Schema.Struct({
  shoppingCartId: SilpoUuid,
  products: Schema.Array(Schema.Struct({ id: SilpoUuid })).check(Schema.isMinLength(1), Schema.isMaxLength(100))
})

/** Cart writes are reconciled by reading the cart again, so only `success` is checked here. */
const WriteOutput = Schema.Struct({ success: Schema.Boolean })

export type ToolError = SilpoToolChanged | SilpoInvalidInput | SilpoNoActiveCart | SilpoUnavailable | McpUnauthorized

/** The typed tools of one verified session. */
export interface SilpoTools {
  /** The allowlisted tools whose pinned hash matched in this session. */
  readonly usable: ReadonlySet<ToolMethod>
  readonly searchProducts: (
    query: string,
    limit: number
  ) => Effect.Effect<SilpoSearch<readonly SilpoProduct[]>, ToolError>
  readonly searchProductsBatch: (
    queries: readonly string[],
    limit: number
  ) => Effect.Effect<SilpoSearch<readonly (readonly SilpoProduct[])[]>, ToolError>
  readonly productDetails: (slug: string) => Effect.Effect<SilpoProductDetails, ToolError>
  readonly readCartSnapshot: Effect.Effect<SilpoCartSnapshot, ToolError>
  readonly readCartById: (shoppingCartId: string) => Effect.Effect<SilpoCartSnapshot, ToolError>
  readonly readCart: Effect.Effect<Cart, ToolError>
  /** Puts products that are not yet in the cart into it in one batched call. */
  readonly addCartItems: (shoppingCartId: string, items: readonly AddCartProduct[]) => Effect.Effect<void, ToolError>
  /** Sets absolute quantities of products already in the cart in one batched call. */
  readonly updateCartItems: (
    shoppingCartId: string,
    items: readonly UpdateCartProduct[]
  ) => Effect.Effect<void, ToolError>
  /** Removes lines from the cart by line-item id in one batched call. */
  readonly removeCartItems: (
    shoppingCartId: string,
    items: readonly RemoveCartProduct[]
  ) => Effect.Effect<void, ToolError>
  /** Company and branch ids seen for a product earlier in this session. */
  readonly cachedProductMeta: (productId: SilpoProductId) => CartProductMeta | undefined
}

const malformed = new SilpoUnavailable({ reason: "MalformedResponse" })
const toolFailed = new SilpoUnavailable({ reason: "ToolFailed" })

const nonEmpty = (value: string | null | undefined): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined

const mapProduct = (raw: RawProduct, forceUnavailable = false): SilpoProduct => {
  const displayRatio = nonEmpty(raw.displayRatio) ?? null
  const stock = forceUnavailable ? 0 : raw.stock
  const inStock = !forceUnavailable && raw.available && stock > 0
  return {
    id: raw.id,
    title: raw.name,
    slug: raw.slug,
    price: raw.price,
    displayPrice: raw.displayPrice,
    oldPrice: raw.oldPrice,
    unit: raw.weighted ? "kg" : (displayRatio ?? "pcs"),
    displayRatio,
    weighted: raw.weighted,
    step: raw.step,
    stock,
    inStock,
    companyId: nonEmpty(raw.companyId) ?? null,
    branchId: nonEmpty(raw.branchId) ?? null,
    image: raw.image,
    specialPrices: raw.specialPrices,
    externalProductId: raw.externalProductId
  }
}

export const cartEntries = (snapshot: SilpoCartSnapshot): readonly SilpoCartEntry[] =>
  Array.from(snapshot.lines.values(), ({ code, productId, quantity, title }) => ({
    productId,
    quantity,
    ...(title === undefined ? {} : { title }),
    ...(code === undefined ? {} : { code })
  }))

export const cartOfSnapshot = (snapshot: SilpoCartSnapshot): Cart =>
  new Map([...snapshot.lines].map(([productId, line]) => [productId, line.quantity]))

/** The tool's structured result, or the JSON in its first text block for servers that send only text. */
export const toolPayload = (result: CallToolResult): Option.Option<unknown> => {
  if (result.structuredContent !== undefined) return Option.some(result.structuredContent)
  const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })
  const first = Schema.decodeUnknownOption(TextBlock)(result.content[0])
  return Option.flatMap(first, (block) => {
    try {
      return Option.some<unknown>(JSON.parse(block.text))
    } catch {
      return Option.none()
    }
  })
}

/** Parses one tool's result with its output schema. A result marked `isError` is a failed call. */
export const parseToolResult = <S extends Schema.Decoder<unknown>>(
  schema: S,
  result: CallToolResult
): Effect.Effect<S["Type"], SilpoUnavailable> => {
  if (result.isError === true) {
    return Effect.fail(toolFailed)
  }
  const payload = toolPayload(result)
  return Option.isNone(payload)
    ? Effect.fail(malformed)
    : Schema.decodeUnknownEffect(schema)(payload.value).pipe(Effect.mapError(() => malformed))
}

const chunkOf = <A>(items: readonly A[], size: number): A[][] => {
  const chunks: A[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

/**
 * Builds the typed tools over a session whose `tools/list` was checked against `allowlist`;
 * `usable` is what passed.
 */
export const makeTools = (
  session: McpSession,
  usable: ReadonlySet<ToolMethod>,
  allowlist: ToolAllowlist
): SilpoTools => {
  let cachedContext: Option.Option<SilpoCartContext> = Option.none()
  const productMeta = new Map<SilpoProductId, CartProductMeta>()

  const rememberMeta = (
    productId: SilpoProductId,
    companyId: string | null | undefined,
    branchId: string | null | undefined
  ) => {
    const company = nonEmpty(companyId)
    const branch = nonEmpty(branchId)
    if (company !== undefined || branch !== undefined) {
      const existing = productMeta.get(productId)
      const nextCompany = company ?? existing?.companyId
      const nextBranch = branch ?? existing?.branchId
      productMeta.set(productId, {
        ...(nextCompany === undefined ? {} : { companyId: nextCompany }),
        ...(nextBranch === undefined ? {} : { branchId: nextBranch })
      })
    }
  }

  const requireUsable = (method: ToolMethod) =>
    required(
      Option.filter(Option.fromUndefinedOr(allowlist[method]), () => usable.has(method)),
      new SilpoToolChanged({ tool: method })
    )

  const call = <I extends Schema.Codec<unknown, unknown>, O extends Schema.Decoder<unknown>>(
    method: ToolMethod,
    input: I,
    output: O,
    args: I["Type"]
  ): Effect.Effect<O["Type"], ToolError> =>
    Effect.gen(function* () {
      const allowed = yield* requireUsable(method)
      const encoded = yield* Schema.encodeUnknownEffect(input)(args).pipe(
        Effect.mapError(() => new SilpoInvalidInput({ tool: method }))
      )
      const record = yield* required(
        Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(encoded),
        malformed
      )
      const result = yield* session.callTool(allowed.name, record)
      return yield* parseToolResult(output, result)
    })

  const getMyCartId: Effect.Effect<string, ToolError> = Effect.gen(function* () {
    const out = yield* call("getMyCart", EmptyInput, MyCartOutput, {})
    if (!out.success) yield* Effect.fail(toolFailed)
    if (!out.exists) yield* Effect.fail(new SilpoNoActiveCart())
    return yield* required(Option.filter(Option.fromNullishOr(out.shoppingCartId), isSilpoUuid), malformed)
  })

  const readCartById = (shoppingCartId: string): Effect.Effect<SilpoCartSnapshot, ToolError> =>
    Effect.gen(function* () {
      const out = yield* call("readCart", CartByIdInput, CartByIdOutput, { shoppingCartId })
      if (!out.success) yield* Effect.fail(toolFailed)
      const lines = new Map<SilpoProductId, SilpoCartLine>()
      let activeBranchId: string | undefined
      let defaultCompanyId = nonEmpty(out.cart.companyId)
      for (const shipment of out.cart.shipments ?? []) {
        const shipmentBranch = nonEmpty(shipment.branchId)
        const shipmentCompany = nonEmpty(shipment.companyId)
        activeBranchId ??= shipmentBranch
        defaultCompanyId ??= shipmentCompany
        for (const item of shipment.products ?? []) {
          // Two lines for one product would make the diff ambiguous.
          if (lines.has(item.productId)) yield* Effect.fail(malformed)
          const companyId = nonEmpty(item.companyId) ?? shipmentCompany ?? defaultCompanyId
          const branchId = nonEmpty(item.branchId) ?? shipmentBranch ?? activeBranchId
          defaultCompanyId ??= companyId
          const comment = nonEmpty(item.comment)
          lines.set(item.productId, {
            id: item.id,
            productId: item.productId,
            companyId,
            branchId,
            quantity: item.quantity,
            comment,
            title: nonEmpty(item.title) ?? nonEmpty(item.name),
            code: item.externalProductId ?? undefined
          })
          rememberMeta(item.productId, companyId, branchId)
        }
      }
      if (lines.size > 500) yield* Effect.fail(malformed)
      const rawDeliveryType = nonEmpty(out.cart.deliveryType)
      const deliveryType = rawDeliveryType === undefined ? undefined : searchDeliveryTypeOf(rawDeliveryType)
      const timeslotStart = nonEmpty(out.cart.timeslot?.start)
      const timeslotEnd = nonEmpty(out.cart.timeslot?.end)
      const context: Option.Option<SilpoCartContext> =
        activeBranchId !== undefined &&
        deliveryType !== undefined &&
        timeslotStart !== undefined &&
        timeslotEnd !== undefined
          ? Option.some({ branchId: activeBranchId, deliveryType, timeslotStart, timeslotEnd })
          : Option.none()
      if (Option.isSome(context)) cachedContext = context
      return { shoppingCartId, context, defaultCompanyId, lines }
    })

  const readCartSnapshot: Effect.Effect<SilpoCartSnapshot, ToolError> = Effect.flatMap(getMyCartId, readCartById)

  const ensureContext: Effect.Effect<SilpoCartContext, ToolError> = Effect.gen(function* () {
    if (Option.isSome(cachedContext)) return cachedContext.value
    const snapshot = yield* readCartSnapshot
    return yield* required(snapshot.context, new SilpoNoActiveCart())
  })

  /** The branch, delivery type and slot to ask Silpo about now. */
  const searchContext = Effect.gen(function* () {
    const { branchId, deliveryType, timeslotStart, timeslotEnd } = yield* ensureContext
    const slot = searchSlot({ start: timeslotStart, end: timeslotEnd }, yield* DateTime.now)
    return {
      args: { branchId, deliveryType, timeslotStart: slot.start, timeslotEnd: slot.end },
      slotPassed: slot.moved
    }
  })

  const searchProductsBatch = (
    queries: readonly string[],
    limit: number
  ): Effect.Effect<SilpoSearch<readonly (readonly SilpoProduct[])[]>, ToolError> =>
    Effect.gen(function* () {
      yield* requireUsable("searchProducts")
      if (queries.length === 0) yield* Effect.fail(new SilpoInvalidInput({ tool: "searchProducts" }))
      const validLimit = yield* Schema.decodeUnknownEffect(SearchLimit)(limit).pipe(
        Effect.mapError(() => new SilpoInvalidInput({ tool: "searchProducts" }))
      )
      const trimmed: string[] = []
      for (const query of queries) {
        const parsed = yield* Schema.decodeUnknownEffect(SearchQuery)(query).pipe(
          Effect.mapError(() => new SilpoInvalidInput({ tool: "searchProducts" }))
        )
        trimmed.push(parsed)
      }
      const { args, slotPassed } = yield* searchContext
      const results: (readonly SilpoProduct[])[] = []
      for (const batch of chunkOf(trimmed, MAX_BATCH_QUERIES)) {
        const out = yield* call("searchProducts", BatchSearchInput, BatchSearchOutput, {
          ...args,
          products: batch,
          limit: validLimit
        })
        if (!out.success) yield* Effect.fail(toolFailed)
        if (out.queries.length !== batch.length) yield* Effect.fail(malformed)
        for (const entry of out.queries) {
          const mapped = entry.products.map((raw) => {
            const product = mapProduct(raw)
            rememberMeta(product.id, product.companyId, product.branchId)
            return product
          })
          results.push(mapped)
        }
      }
      return { found: results, slotPassed }
    })

  const searchProducts = (query: string, limit: number) =>
    Effect.map(searchProductsBatch([query], limit), ({ found, slotPassed }) => ({
      found: found[0] ?? [],
      slotPassed
    }))

  const productDetails = (slug: string): Effect.Effect<SilpoProductDetails, ToolError> =>
    Effect.gen(function* () {
      yield* requireUsable("productDetails")
      const validSlug = yield* Schema.decodeUnknownEffect(SlugInput)(slug).pipe(
        Effect.mapError(() => new SilpoInvalidInput({ tool: "productDetails" }))
      )
      const { args } = yield* searchContext
      const out = yield* call("productDetails", DetailsInput, DetailsOutput, { ...args, slug: validSlug })
      if (!out.success) yield* Effect.fail(toolFailed)
      const raw = out.product
      const base = mapProduct(raw, !raw.hasOfferAtBranch)
      if (raw.hasOfferAtBranch) {
        rememberMeta(base.id, base.companyId, base.branchId)
      }
      return {
        ...base,
        hasOfferAtBranch: raw.hasOfferAtBranch,
        ratio: nonEmpty(raw.ratio) ?? null,
        url: raw.url,
        images: raw.images,
        attributes: raw.attributes
      }
    })

  const checkWrite = (effect: Effect.Effect<{ readonly success: boolean }, ToolError>) =>
    Effect.flatMap(effect, (out) => (out.success ? Effect.void : Effect.fail(toolFailed)))

  return {
    usable,
    searchProducts,
    searchProductsBatch,
    productDetails,
    readCartSnapshot,
    readCartById,
    readCart: Effect.map(readCartSnapshot, cartOfSnapshot),
    addCartItems: (shoppingCartId, items) =>
      checkWrite(
        call("addCartItem", AddCartProductsInput, WriteOutput, {
          shoppingCartId,
          products: items.map((item) => ({
            productId: item.productId,
            companyId: item.companyId,
            branchId: item.branchId,
            quantity: item.quantity,
            ...(item.comment === undefined ? {} : { comment: item.comment })
          }))
        })
      ),
    updateCartItems: (shoppingCartId, items) =>
      checkWrite(
        call("updateCartItem", UpdateCartProductsInput, WriteOutput, {
          shoppingCartId,
          products: items.map((item) => ({
            id: item.id,
            quantity: item.quantity,
            ...(item.comment === undefined ? {} : { comment: item.comment })
          }))
        })
      ),
    removeCartItems: (shoppingCartId, items) =>
      checkWrite(
        call("removeCartItem", RemoveCartProductsInput, WriteOutput, {
          shoppingCartId,
          products: items.map((item) => ({ id: item.id }))
        })
      ),
    cachedProductMeta: (productId) => productMeta.get(productId)
  }
}
