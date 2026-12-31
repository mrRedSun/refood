import { type Cart, SilpoProductId } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import type { ToolAllowlist, ToolMethod } from "./Allowlist.ts"
import { SilpoInvalidInput, SilpoToolChanged, SilpoUnavailable } from "./Errors.ts"
import type { CallToolResult, McpSession, McpUnauthorized } from "./Mcp.ts"
import { required } from "./Require.ts"

// One typed method per allowlisted tool, with its own input and output schemas. There is no
// generic call: a tool without a method here cannot be reached.

const Title = Schema.NonEmptyString.check(Schema.isMaxLength(500))

/** A product as Silpo describes it. Its text is Silpo's, so callers treat it as data. */
export const SilpoProduct = Schema.Struct({
  id: SilpoProductId,
  title: Title,
  /** Price per unit in hryvnias. */
  price: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  unit: Schema.String.check(Schema.isMaxLength(50)),
  inStock: Schema.Boolean
})
export type SilpoProduct = typeof SilpoProduct.Type

export const SilpoProductDetails = Schema.Struct({
  ...SilpoProduct.fields,
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(5_000)))
})
export type SilpoProductDetails = typeof SilpoProductDetails.Type

const Quantity = Schema.Finite.check(Schema.isGreaterThan(0))

const SearchInput = Schema.Struct({
  query: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
})
const SearchOutput = Schema.Struct({ products: Schema.Array(SilpoProduct).check(Schema.isMaxLength(50)) })

const DetailsInput = Schema.Struct({ productId: SilpoProductId })
const DetailsOutput = Schema.Struct({ product: SilpoProductDetails })

const CartInput = Schema.Struct({})
const CartOutput = Schema.Struct({
  items: Schema.Array(Schema.Struct({ productId: SilpoProductId, quantity: Quantity })).check(Schema.isMaxLength(500))
})

const SetLineInput = Schema.Struct({ productId: SilpoProductId, quantity: Quantity })
const RemoveLineInput = Schema.Struct({ productId: SilpoProductId })

/** Cart writes are reconciled by reading the cart again, so their own output is not relied on. */
const WriteOutput = Schema.Unknown

export type ToolError = SilpoToolChanged | SilpoInvalidInput | SilpoUnavailable | McpUnauthorized

/** The typed tools of one verified session. */
export interface SilpoTools {
  /** The allowlisted tools whose pinned hash matched in this session. */
  readonly usable: ReadonlySet<ToolMethod>
  readonly searchProducts: (query: string, limit: number) => Effect.Effect<readonly SilpoProduct[], ToolError>
  readonly productDetails: (productId: SilpoProductId) => Effect.Effect<SilpoProductDetails, ToolError>
  readonly readCart: Effect.Effect<Cart, ToolError>
  /** Puts a product that is not in the cart into it. */
  readonly addCartItem: (productId: SilpoProductId, quantity: number) => Effect.Effect<void, ToolError>
  /** Sets the quantity of a product already in the cart. */
  readonly updateCartItem: (productId: SilpoProductId, quantity: number) => Effect.Effect<void, ToolError>
  readonly removeCartItem: (productId: SilpoProductId) => Effect.Effect<void, ToolError>
}

const malformed = new SilpoUnavailable({ reason: "MalformedResponse" })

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
    return Effect.fail(new SilpoUnavailable({ reason: "ToolFailed" }))
  }
  const payload = toolPayload(result)
  return Option.isNone(payload)
    ? Effect.fail(malformed)
    : Schema.decodeUnknownEffect(schema)(payload.value).pipe(Effect.mapError(() => malformed))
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
  const call = <I extends Schema.Codec<unknown, unknown>, O extends Schema.Decoder<unknown>>(
    method: ToolMethod,
    input: I,
    output: O,
    args: I["Type"]
  ): Effect.Effect<O["Type"], ToolError> =>
    Effect.gen(function* () {
      const allowed = yield* required(
        Option.filter(Option.fromUndefinedOr(allowlist[method]), () => usable.has(method)),
        new SilpoToolChanged({ tool: method })
      )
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

  return {
    usable,
    searchProducts: (query, limit) =>
      call("searchProducts", SearchInput, SearchOutput, { query, limit }).pipe(Effect.map((out) => out.products)),
    productDetails: (productId) =>
      call("productDetails", DetailsInput, DetailsOutput, { productId }).pipe(Effect.map((out) => out.product)),
    readCart: call("readCart", CartInput, CartOutput, {}).pipe(
      Effect.flatMap((out) => {
        const cart = new Map<SilpoProductId, number>()
        for (const item of out.items) {
          // Two lines for one product would make the diff ambiguous.
          if (cart.has(item.productId)) return Effect.fail(malformed)
          cart.set(item.productId, item.quantity)
        }
        return Effect.succeed(cart)
      })
    ),
    addCartItem: (productId, quantity) =>
      call("addCartItem", SetLineInput, WriteOutput, { productId, quantity }).pipe(Effect.asVoid),
    updateCartItem: (productId, quantity) =>
      call("updateCartItem", SetLineInput, WriteOutput, { productId, quantity }).pipe(Effect.asVoid),
    removeCartItem: (productId) =>
      call("removeCartItem", RemoveLineInput, WriteOutput, { productId }).pipe(Effect.asVoid)
  }
}
