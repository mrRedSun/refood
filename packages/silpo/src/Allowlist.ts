import { canonicalJson, sha256Hex } from "./Canonical.ts"
import type { RemoteTool } from "./Mcp.ts"

/** The kinds of Silpo tool ADR 0004 allows. */
export const ALLOWED_KINDS = [
  "ProductSearch",
  "ProductDetails",
  "CartRead",
  "CartAddItem",
  "CartUpdateItem",
  "CartRemoveItem"
] as const
export type AllowedKind = (typeof ALLOWED_KINDS)[number]

/**
 * The kinds ADR 0004 excludes, whatever Silpo calls them. No entry of the allowlist may be one of
 * them, and no method exists for them.
 */
export const EXCLUDED_KINDS = [
  "Checkout",
  "OrderPlacement",
  "Payment",
  "GiftCertificate",
  "BonusPoints",
  "DeliveryAddress",
  "DeliverySlot",
  "HoldOrReserve",
  "Profile",
  "Family",
  "OrderHistory",
  "AddressPromotions"
] as const

/** refood's typed methods, each mapped to one allowed kind. A method has no tool until allowlisted. */
export const TOOL_METHODS = [
  "searchProducts",
  "productDetails",
  "getMyCart",
  "readCart",
  "addCartItem",
  "updateCartItem",
  "removeCartItem"
] as const
export type ToolMethod = (typeof TOOL_METHODS)[number]

/** The kind each method is, so an entry can be checked against ADR 0004. */
export const METHOD_KINDS = {
  searchProducts: "ProductSearch",
  productDetails: "ProductDetails",
  getMyCart: "CartRead",
  readCart: "CartRead",
  addCartItem: "CartAddItem",
  updateCartItem: "CartUpdateItem",
  removeCartItem: "CartRemoveItem"
} as const satisfies Readonly<Record<ToolMethod, AllowedKind>>

export interface AllowedTool {
  readonly kind: AllowedKind
  /** The tool's exact name in Silpo's `tools/list`. */
  readonly name: string
  /** SHA-256 of the canonical JSON of the tool's name, description, inputSchema and outputSchema. */
  readonly pin: string
}

/** An allowlist: the Silpo tool each method may call, if any. Keys are refood's method names. */
export type ToolAllowlist = Readonly<Partial<Record<ToolMethod, AllowedTool>>>

/**
 * The closed, default-deny allowlist reviewed from Silpo's live `tools/list` (MCP `2026-07-28`)
 * and checked against ADR 0004. Every excluded kind — checkout, orders, payment, bonuses,
 * certificates, addresses, timeslots, cart creation, full cart clearing, profile, family, and
 * address promotions — stays off this list and unreachable.
 *
 * Each pin is the SHA-256 of canonical JSON (RFC 8785) over `{ name, description, inputSchema,
 * outputSchema }`. A tool whose pin no longer matches is refused with `SilpoToolChanged` until
 * reviewed again.
 */
export const SILPO_TOOL_ALLOWLIST = {
  searchProducts: {
    kind: "ProductSearch",
    name: "silpo_find_products_batch",
    pin: "dcad7d978d70fe877d4d9fdc34617f6cac8cf213667f4548801678af07e6acc9"
  },
  productDetails: {
    kind: "ProductDetails",
    name: "silpo_get_product_details",
    pin: "0964f3798293342b8ae105d40cacb3eca1371f2288ac46039055322fe19b2aeb"
  },
  getMyCart: {
    kind: "CartRead",
    name: "silpo_get_my_shopping_cart",
    pin: "3cd4b8f5f3351929d8a2198d25fc2a69f356d7e0e740268337c4d04eecbf2fd9"
  },
  readCart: {
    kind: "CartRead",
    name: "silpo_get_shopping_cart_by_id",
    pin: "8058fae12aac9aac8b69d44684f87e738ffcd8c38af8c6141848df502aa2410e"
  },
  addCartItem: {
    kind: "CartAddItem",
    name: "silpo_add_cart_products",
    pin: "3b28d9ac8d387a1051f446cb66512dd41bf85137c18cf24952d708868d80a1da"
  },
  updateCartItem: {
    kind: "CartUpdateItem",
    name: "silpo_update_cart_products",
    pin: "60bfb94571935ecc0c88ea33073f135e52f3acb13f828b2d05d1128ab9a49afa"
  },
  removeCartItem: {
    kind: "CartRemoveItem",
    name: "silpo_remove_cart_products",
    pin: "1c949c985f02b6b35914d5c343dbf7c7838cc8f6ff01920009c665e010bb5835"
  }
} as const satisfies ToolAllowlist

/** The hash a tool is pinned by (ADR 0004). An absent description or output schema hashes as null. */
export const toolHash = (tool: RemoteTool): string =>
  sha256Hex(
    canonicalJson({
      name: tool.name,
      description: tool.description ?? null,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema ?? null
    }) ?? ""
  )

/**
 * Which allowlisted tools a `tools/list` answer lets refood call: present once, with the pinned
 * hash, and of the kind its method is.
 */
export const verifyTools = (remote: readonly RemoteTool[], allowlist: ToolAllowlist): ReadonlySet<ToolMethod> => {
  const usable = new Set<ToolMethod>()
  for (const method of TOOL_METHODS) {
    const allowed = allowlist[method]
    if (allowed?.kind !== METHOD_KINDS[method]) continue
    const matches = remote.filter((tool) => tool.name === allowed.name)
    const only = matches.length === 1 ? matches[0] : undefined
    if (only !== undefined && toolHash(only) === allowed.pin) {
      usable.add(method)
    }
  }
  return usable
}
