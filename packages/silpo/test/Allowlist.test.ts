import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { toolHash, verifyTools } from "../src/Allowlist.ts"
import * as Silpo from "../src/index.ts"
import { ALLOWED_KINDS, EXCLUDED_KINDS, SILPO_TOOL_ALLOWLIST } from "../src/index.ts"
import { RemoteTool } from "../src/Mcp.ts"
import { fixtureTools } from "./support/FakeSilpo.ts"

const remoteTools = (): RemoteTool[] =>
  fixtureTools().flatMap((tool) => Option.toArray(Schema.decodeUnknownOption(RemoteTool)(tool)))

describe("the Silpo allowlist", () => {
  it("is exactly these methods, kinds and remote names", () => {
    assert.deepStrictEqual(
      Object.entries(SILPO_TOOL_ALLOWLIST).map(([method, tool]) => [method, tool.kind, tool.name]),
      [
        ["searchProducts", "ProductSearch", "PLACEHOLDER_search_products"],
        ["productDetails", "ProductDetails", "PLACEHOLDER_get_product"],
        ["readCart", "CartRead", "PLACEHOLDER_get_cart"],
        ["addCartItem", "CartAddItem", "PLACEHOLDER_add_cart_item"],
        ["updateCartItem", "CartUpdateItem", "PLACEHOLDER_update_cart_item"],
        ["removeCartItem", "CartRemoveItem", "PLACEHOLDER_remove_cart_item"]
      ]
    )
  })

  it("holds only allowed kinds, none of the excluded ones", () => {
    const excluded: readonly string[] = EXCLUDED_KINDS
    for (const tool of Object.values(SILPO_TOOL_ALLOWLIST)) {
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
      /^(checkout|orders?|pay\w*|gift|certificates?|bonus\w*|points?|loyalty|address\w*|slots?|deliver\w*|reserv\w*|hold\w*|profile|family|history|promo\w*)$/i
    for (const tool of Object.values(SILPO_TOOL_ALLOWLIST)) {
      const words = tool.name.split(/[^A-Za-z]+|(?=[A-Z][a-z])/).filter((word) => word.length > 0)
      assert.deepStrictEqual(
        words.filter((word) => excludedWord.test(word)),
        []
      )
    }
  })

  it("pins each tool by a SHA-256 hex hash", () => {
    for (const tool of Object.values(SILPO_TOOL_ALLOWLIST)) {
      assert.match(tool.pin, /^[0-9a-f]{64}$/)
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
    assert.deepStrictEqual([...verifyTools(remoteTools())].sort(), Object.keys(SILPO_TOOL_ALLOWLIST).sort())
  })

  it("never makes an excluded tool usable, even when Silpo lists it", () => {
    const usable: ReadonlySet<string> = verifyTools(remoteTools())
    const listed = remoteTools().map((tool) => tool.name)
    assert.include(listed, "PLACEHOLDER_checkout")
    assert.include(listed, "PLACEHOLDER_apply_bonus_points")
    for (const name of ["PLACEHOLDER_checkout", "PLACEHOLDER_apply_bonus_points", "PLACEHOLDER_set_delivery_address"]) {
      assert.isFalse(usable.has(name))
    }
  })

  it("refuses a tool whose description changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "PLACEHOLDER_add_cart_item"
        ? { ...tool, description: `${tool.description ?? ""} Also checks out.` }
        : tool
    )
    const usable = verifyTools(tools)
    assert.isFalse(usable.has("addCartItem"))
    assert.isTrue(usable.has("readCart"))
  })

  it("refuses a tool whose input schema changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "PLACEHOLDER_get_cart"
        ? { ...tool, inputSchema: { ...tool.inputSchema, properties: { couponCode: { type: "string" } } } }
        : tool
    )
    assert.isFalse(verifyTools(tools).has("readCart"))
  })

  it("refuses a tool listed twice and a tool that is missing", () => {
    const tools = remoteTools()
    const cart = tools.find((tool) => tool.name === "PLACEHOLDER_get_cart")
    assert.isDefined(cart)
    const usable = verifyTools([...tools.filter((tool) => tool.name !== "PLACEHOLDER_get_product"), cart])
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
