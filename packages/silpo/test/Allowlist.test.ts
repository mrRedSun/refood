import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { type AllowedTool, METHOD_KINDS, type ToolAllowlist, toolHash, verifyTools } from "../src/Allowlist.ts"
import * as Silpo from "../src/index.ts"
import { ALLOWED_KINDS, EXCLUDED_KINDS, SILPO_TOOL_ALLOWLIST } from "../src/index.ts"
import { RemoteTool } from "../src/Mcp.ts"
import { fixtureTools } from "./support/FakeSilpo.ts"
import { TEST_ALLOWLIST } from "./support/TestAllowlist.ts"

const remoteTools = (): RemoteTool[] =>
  fixtureTools().flatMap((tool) => Option.toArray(Schema.decodeUnknownOption(RemoteTool)(tool)))

const entries = (allowlist: ToolAllowlist): [string, AllowedTool][] => Object.entries(allowlist)

describe("the Silpo allowlist", () => {
  it("is empty until a reviewed tools/list fills it", () => {
    assert.deepStrictEqual(entries(SILPO_TOOL_ALLOWLIST), [])
  })

  it("gives each method the kind ADR 0004 allows for it", () => {
    assert.deepStrictEqual(METHOD_KINDS, {
      searchProducts: "ProductSearch",
      productDetails: "ProductDetails",
      readCart: "CartRead",
      addCartItem: "CartAddItem",
      updateCartItem: "CartUpdateItem",
      removeCartItem: "CartRemoveItem"
    })
  })

  it("holds only allowed kinds, none of the excluded ones", () => {
    const excluded: readonly string[] = EXCLUDED_KINDS
    for (const [, tool] of [...entries(SILPO_TOOL_ALLOWLIST), ...entries(TEST_ALLOWLIST)]) {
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
    for (const [, tool] of [...entries(SILPO_TOOL_ALLOWLIST), ...entries(TEST_ALLOWLIST)]) {
      const words = tool.name.split(/[^A-Za-z]+|(?=[A-Z][a-z])/).filter((word) => word.length > 0)
      assert.deepStrictEqual(
        words.filter((word) => excludedWord.test(word)),
        []
      )
    }
  })

  it("pins each tool by a SHA-256 hex hash", () => {
    for (const [, tool] of [...entries(SILPO_TOOL_ALLOWLIST), ...entries(TEST_ALLOWLIST)]) {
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
    assert.deepStrictEqual([...verifyTools(remoteTools(), TEST_ALLOWLIST)].sort(), Object.keys(TEST_ALLOWLIST).sort())
  })

  it("lets nothing through with the real, empty allowlist", () => {
    assert.strictEqual(verifyTools(remoteTools(), SILPO_TOOL_ALLOWLIST).size, 0)
  })

  it("refuses an entry whose kind is not its method's", () => {
    const swapped: ToolAllowlist = { ...TEST_ALLOWLIST, readCart: { ...TEST_ALLOWLIST.readCart, kind: "CartAddItem" } }
    const usable = verifyTools(remoteTools(), swapped)
    assert.isFalse(usable.has("readCart"))
    assert.isTrue(usable.has("searchProducts"))
  })

  it("never makes an excluded tool usable, even when Silpo lists it", () => {
    const usable: ReadonlySet<string> = verifyTools(remoteTools(), TEST_ALLOWLIST)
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
    const usable = verifyTools(tools, TEST_ALLOWLIST)
    assert.isFalse(usable.has("addCartItem"))
    assert.isTrue(usable.has("readCart"))
  })

  it("refuses a tool whose input schema changed", () => {
    const tools = remoteTools().map((tool) =>
      tool.name === "PLACEHOLDER_get_cart"
        ? { ...tool, inputSchema: { ...tool.inputSchema, properties: { couponCode: { type: "string" } } } }
        : tool
    )
    assert.isFalse(verifyTools(tools, TEST_ALLOWLIST).has("readCart"))
  })

  it("refuses a tool listed twice and a tool that is missing", () => {
    const tools = remoteTools()
    const cart = tools.find((tool) => tool.name === "PLACEHOLDER_get_cart")
    assert.isDefined(cart)
    const usable = verifyTools(
      [...tools.filter((tool) => tool.name !== "PLACEHOLDER_get_product"), cart],
      TEST_ALLOWLIST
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
