import { assert, describe, it } from "@effect/vitest"
import { checkPins, isExcludedKind, type ListedTool, pinnedTools, toolHash } from "../src/index.ts"

const search: ListedTool = {
  name: "search_products",
  description: "Find products by text",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  outputSchema: { type: "object" }
}

describe("tool pins", () => {
  it("allows a pinned tool whose hash matches, whatever the key order Silpo sends", () => {
    const reordered: ListedTool = {
      outputSchema: { type: "object" },
      inputSchema: { required: ["query"], properties: { query: { type: "string" } }, type: "object" },
      description: "Find products by text",
      name: "search_products"
    }
    const check = checkPins([reordered], { search_products: toolHash(search) })
    assert.deepStrictEqual([...check.usable], ["search_products"])
    assert.strictEqual(check.refused.length, 0)
  })

  it("refuses a pinned tool whose description or schema changed, or that is missing", () => {
    const pins = { search_products: toolHash(search), read_cart: toolHash({ name: "read_cart", inputSchema: {} }) }
    const changed = { ...search, description: "Find products and apply bonus points" }
    const check = checkPins([changed], pins)
    assert.strictEqual(check.usable.size, 0)
    assert.deepStrictEqual(
      check.refused.map((error) => [error._tag, error.tool, error.reason]),
      [
        ["SilpoToolChanged", "search_products", "changed"],
        ["SilpoToolChanged", "read_cart", "missing"]
      ]
    )
  })

  it("ignores every listed tool that is not pinned", () => {
    const check = checkPins([search, { name: "checkout", inputSchema: {} }], {})
    assert.strictEqual(check.usable.size, 0)
  })

  it("recognises the kinds ADR 0004 excludes", () => {
    for (const name of [
      "checkout_cart",
      "create_order",
      "pay_invoice",
      "apply_bonus",
      "set_delivery_address",
      "reserve_slot",
      "get_profile",
      "order_history",
      "family_members",
      "use_gift_certificate"
    ]) {
      assert.isTrue(isExcludedKind({ name }), name)
    }
    for (const name of ["search_products", "get_cart", "add_to_cart", "update_cart_item", "remove_cart_item"]) {
      assert.isFalse(isExcludedKind({ name }), name)
    }
  })

  it("has no tool yet, and none of an excluded kind", () => {
    // Names come from a reviewed tools/list response only (issue #16); none is guessed.
    assert.deepStrictEqual(Object.keys(pinnedTools), [])
    assert.isTrue(Object.keys(pinnedTools).every((name) => !isExcludedKind({ name })))
  })
})
