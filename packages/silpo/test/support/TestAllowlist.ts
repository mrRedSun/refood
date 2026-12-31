import type { ToolAllowlist } from "../../src/Allowlist.ts"

/**
 * An allowlist over the invented tools in test/fixtures/tools-list.json, so the tests exercise
 * pinning and the typed methods while the real allowlist stays empty until it is reviewed. Each
 * pin is the hash of the fixture's definition of that tool.
 */
export const TEST_ALLOWLIST = {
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
} as const satisfies ToolAllowlist
