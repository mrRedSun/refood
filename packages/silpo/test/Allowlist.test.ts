import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { type AllowedTool, METHOD_KINDS, type ToolAllowlist, toolHash, verifyTools } from "../src/Allowlist.ts"
import * as Silpo from "../src/index.ts"
import { ALLOWED_KINDS, EXCLUDED_KINDS, SILPO_TOOL_ALLOWLIST } from "../src/index.ts"
import { RemoteTool } from "../src/Mcp.ts"
import { fixtureTools } from "./support/FakeSilpo.ts"

const remoteTools = (): RemoteTool[] =>
  fixtureTools().flatMap((tool) => Option.toArray(Schema.decodeUnknownOption(RemoteTool)(tool)))

const entries = (allowlist: ToolAllowlist): [string, AllowedTool][] => Object.entries(allowlist)

describe("the Silpo allowlist", () => {
  it("contains exactly the 7 reviewed live Silpo tools and nothing else", () => {
    assert.deepStrictEqual(
      Object.fromEntries(entries(SILPO_TOOL_ALLOWLIST).map(([method, tool]) => [method, [tool.name, tool.kind]])),
      {
        searchProducts: ["silpo_find_products_batch", "ProductSearch"],
        productDetails: ["silpo_get_product_details", "ProductDetails"],
        getMyCart: ["silpo_get_my_shopping_cart", "CartRead"],
        readCart: ["silpo_get_shopping_cart_by_id", "CartRead"],
        addCartItem: ["silpo_add_cart_products", "CartAddItem"],
        updateCartItem: ["silpo_update_cart_products", "CartUpdateItem"],
        removeCartItem: ["silpo_remove_cart_products", "CartRemoveItem"]
      }
    )
  })

  it("gives each method the kind ADR 0004 allows for it", () => {
    assert.deepStrictEqual(METHOD_KINDS, {
      searchProducts: "ProductSearch",
      productDetails: "ProductDetails",
      getMyCart: "CartRead",
      readCart: "CartRead",
      addCartItem: "CartAddItem",
      updateCartItem: "CartUpdateItem",
      removeCartItem: "CartRemoveItem"
    })
  })

  it("holds only allowed kinds, none of the excluded ones", () => {
    const excluded: readonly string[] = EXCLUDED_KINDS
    for (const [, tool] of entries(SILPO_TOOL_ALLOWLIST)) {
      assert.include(ALLOWED_KINDS, tool.kind)
      assert.notInclude(excluded, tool.kind)
    }
    assert.deepStrictEqual(
      ALLOWED_KINDS.filter((kind) => excluded.includes(kind)),
      []
    )
  })

  it("names no tool that reads like an excluded kind", () => {
    const excludedWord =
      /^(checkout|orders?|pay\w*|gift|certificates?|bonus\w*|points?|loyalty|address\w*|slots?|deliver\w*|reserv\w*|hold\w*|profile|family|history|promo\w*|create|clear)$/i
    for (const [, tool] of entries(SILPO_TOOL_ALLOWLIST)) {
      const words = tool.name.split(/[^A-Za-z]+|(?=[A-Z][a-z])/).filter((word) => word.length > 0)
      assert.deepStrictEqual(
        words.filter((word) => excludedWord.test(word)),
        []
      )
    }
  })

  it("pins each tool by a SHA-256 hex hash matching toolHash of the reviewed schema", () => {
    const byName = new Map(remoteTools().map((tool) => [tool.name, tool]))
    for (const [, allowed] of entries(SILPO_TOOL_ALLOWLIST)) {
      assert.match(allowed.pin, /^[0-9a-f]{64}$/)
      const remote = byName.get(allowed.name)
      assert.isDefined(remote, `fixture missing ${allowed.name}`)
      assert.strictEqual(toolHash(remote), allowed.pin)
    }
  })

  it("exports no generic way to call a tool", () => {
    const exported = Object.keys(Silpo)
    assert.deepStrictEqual(
      exported.filter((name) => /^(call|invoke|execute|raw)|calltool/i.test(name)),
      []
    )
  })
})

describe("schema-hash pinning", () => {
  it("lets every allowlisted tool through when tools/list matches the pins", () => {
    assert.deepStrictEqual(
      [...verifyTools(remoteTools(), SILPO_TOOL_ALLOWLIST)].sort(),
      Object.keys(SILPO_TOOL_ALLOWLIST).sort()
    )
  })

  it("lets nothing through with an empty allowlist", () => {
    assert.strictEqual(verifyTools(remoteTools(), {}).size, 0)
  })

  it("refuses an entry whose kind is not its method's", () => {
    const swapped: ToolAllowlist = {
      ...SILPO_TOOL_ALLOWLIST,
      readCart: { ...SILPO_TOOL_ALLOWLIST.readCart, kind: "CartAddItem" }
    }
    const usable = verifyTools(remoteTools(), swapped)
    assert.isFalse(usable.has("readCart"))
    assert.isTrue(usable.has("searchProducts"))
  })

  it("never makes an excluded or unreviewed tool usable, even when Silpo lists it", () => {
    const usable: ReadonlySet<string> = verifyTools(remoteTools(), SILPO_TOOL_ALLOWLIST)
    const listed = remoteTools().map((tool) => tool.name)
    const excludedNames = [
      "silpo_create_shopping_cart",
      "silpo_get_products",
      "silpo_checkout",
      "silpo_apply_bonus_points",
      "silpo_find_address",
      "silpo_get_time_slots",
      "silpo_clear_shopping_cart"
    ]
    const allowlistedNames = new Set(entries(SILPO_TOOL_ALLOWLIST).map(([, tool]) => tool.name))
    for (const name of excludedNames) {
      assert.include(listed, name)
      assert.isFalse(allowlistedNames.has(name))
      assert.isFalse(usable.has(name))
    }
  })

  it("refuses a tool whose description changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "silpo_add_cart_products"
        ? { ...tool, description: `${tool.description ?? ""} Also checks out.` }
        : tool
    )
    const usable = verifyTools(tools, SILPO_TOOL_ALLOWLIST)
    assert.isFalse(usable.has("addCartItem"))
    assert.isTrue(usable.has("readCart"))
  })

  it("refuses a tool whose input schema changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "silpo_get_shopping_cart_by_id"
        ? { ...tool, inputSchema: { ...tool.inputSchema, properties: { couponCode: { type: "string" } } } }
        : tool
    )
    assert.isFalse(verifyTools(tools, SILPO_TOOL_ALLOWLIST).has("readCart"))
  })

  it("refuses a tool whose output schema changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "silpo_get_my_shopping_cart" ? { ...tool, outputSchema: { type: "object" } } : tool
    )
    assert.isFalse(verifyTools(tools, SILPO_TOOL_ALLOWLIST).has("getMyCart"))
  })

  it("refuses a tool listed twice and a tool that is missing", () => {
    const tools = remoteTools()
    const cart = tools.find((tool) => tool.name === "silpo_get_shopping_cart_by_id")
    assert.isDefined(cart)
    const usable = verifyTools(
      [...tools.filter((tool) => tool.name !== "silpo_get_product_details"), cart],
      SILPO_TOOL_ALLOWLIST
    )
    assert.isFalse(usable.has("readCart"))
    assert.isFalse(usable.has("productDetails"))
  })

  it("hashes canonical JSON, so key order does not matter", () => {
    const [first] = remoteTools()
    assert.isDefined(first)
    const reordered: RemoteTool = {
      outputSchema: first.outputSchema ?? {},
      inputSchema: Object.fromEntries(Object.entries(first.inputSchema).reverse()),
      description: first.description ?? "",
      name: first.name
    }
    assert.strictEqual(toolHash(reordered), toolHash({ ...first, outputSchema: first.outputSchema ?? {} }))
  })
})
