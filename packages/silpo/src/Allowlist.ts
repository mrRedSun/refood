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

/** refood's typed methods, one per allowed kind. A method has no tool until the allowlist names one. */
export const TOOL_METHODS = [
  "searchProducts",
  "productDetails",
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
 * ┌──────────────────────────────────────────────────────────────────────────────────────────┐
 * │ EMPTY UNTIL REVIEWED. Silpo's real tool names were not available when this was written,   │
 * │ so no tool is allowlisted and every method fails with SilpoToolChanged, which is the safe │
 * │ failure: nothing can be called. Fill it from a reviewed `tools/list` response             │
 * │ (`pnpm silpo:live-tools` prints each name and hash), check each tool against ADR 0004,    │
 * │ and record the names in ADR 0004. Tests use their own allowlist over invented tools.      │
 * └──────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * The closed, default-deny allowlist: a Silpo tool missing from it has no method and cannot be
 * called.
 */
export const SILPO_TOOL_ALLOWLIST: ToolAllowlist = {}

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
