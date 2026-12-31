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

export interface AllowedTool {
  readonly kind: AllowedKind
  /** The tool's exact name in Silpo's `tools/list`. */
  readonly name: string
  /** SHA-256 of the canonical JSON of the tool's name, description, inputSchema and outputSchema. */
  readonly pin: string
}

/**
 * ┌──────────────────────────────────────────────────────────────────────────────────────────┐
 * │ PLACEHOLDERS. Silpo's real tool names were not available when this was written, so every  │
 * │ name below is invented and every pin is the hash of an invented definition (the fixture   │
 * │ in test/fixtures/tools-list.json). Against the live server each tool reads as missing and │
 * │ is refused with SilpoToolChanged, which is the safe failure. Replace the names and pins   │
 * │ from a reviewed `tools/list` response (scripts/silpo-live-tools.ts prints both), check     │
 * │ each tool against ADR 0004, and record the names in ADR 0004.                             │
 * └──────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * The closed, default-deny allowlist: a Silpo tool missing from it has no method and cannot be
 * called. Keys are refood's method names.
 */
export const SILPO_TOOL_ALLOWLIST = {
  searchProducts: {
    kind: "ProductSearch",
    name: "PLACEHOLDER_search_products",
    pin: "e083d03a99646c001d2aea273668d570605247cefc8fa0b241ef0035ccd4eec0"
  },
  productDetails: {
    kind: "ProductDetails",
    name: "PLACEHOLDER_get_product",
    pin: "370b773979b93c6b4e7993f962634b88bdc48ed1255dbe6dc3e88c6b1a9a5d00"
  },
  readCart: {
    kind: "CartRead",
    name: "PLACEHOLDER_get_cart",
    pin: "e350f3ffe42b7ab9b46d7f4cb50f9158a82f4b0a4e4d9354aeea7976a7a2971c"
  },
  addCartItem: {
    kind: "CartAddItem",
    name: "PLACEHOLDER_add_cart_item",
    pin: "25d9a04b1e18d73afecf32d08b2b704120d32c08bc5d1b5bd7c4f97e93397ea2"
  },
  updateCartItem: {
    kind: "CartUpdateItem",
    name: "PLACEHOLDER_update_cart_item",
    pin: "ff5031bee5dc8247ce8af20c3782a083011c5d7ba13aaae2cda62521a0b5f8d4"
  },
  removeCartItem: {
    kind: "CartRemoveItem",
    name: "PLACEHOLDER_remove_cart_item",
    pin: "30be1204842ecc2d28d9248b8424041a5bccb9975013d31d9af8ede7fe15a1bf"
  }
} as const satisfies Readonly<Record<string, AllowedTool>>

export type ToolMethod = keyof typeof SILPO_TOOL_ALLOWLIST

export const TOOL_METHODS: readonly ToolMethod[] = [
  "searchProducts",
  "productDetails",
  "readCart",
  "addCartItem",
  "updateCartItem",
  "removeCartItem"
]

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

/** Which allowlisted tools a `tools/list` answer lets refood call: present once, with the pinned hash. */
export const verifyTools = (remote: readonly RemoteTool[]): ReadonlySet<ToolMethod> => {
  const usable = new Set<ToolMethod>()
  for (const method of TOOL_METHODS) {
    const allowed = SILPO_TOOL_ALLOWLIST[method]
    const matches = remote.filter((tool) => tool.name === allowed.name)
    const only = matches.length === 1 ? matches[0] : undefined
    if (only !== undefined && toolHash(only) === allowed.pin) {
      usable.add(method)
    }
  }
  return usable
}
