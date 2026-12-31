import { assert, describe, it } from "@effect/vitest"
import { RecipeView } from "@refood/domain"
import type { ToolResult } from "@refood/mcp-server"
import { Schema } from "effect"
import { cardsOf } from "../src/index.ts"

const id = "00000000-0000-4000-8000-000000000001"

const view = Schema.decodeUnknownSync(RecipeView)({
  id,
  revisionId: id,
  revisionNumber: 1,
  version: 0,
  content: { title: "Борщ", locale: "uk", servings: 4, ingredients: [], steps: [] },
  image: null,
  authorId: id,
  revisedAt: "2026-12-31T00:00:00Z"
})

const ok = (content: Schema.Json): ToolResult => ({ isError: false, content, untrusted: false })

describe("tool cards", () => {
  it("shows a saved Recipe from the view the tool returns", () => {
    const content = Schema.decodeUnknownSync(Schema.Json)(Schema.encodeSync(RecipeView)(view))

    assert.deepStrictEqual(cardsOf("create_recipe", ok(content)), [
      { _tag: "Recipe", recipeId: view.id, title: "Борщ" }
    ])
    assert.deepStrictEqual(cardsOf("get_recipe", ok(content)), [])
  })

  it("shows what a cart sync changed, read from inside the untrusted notice", () => {
    const changed = [{ productId: "p1", from: 0, to: 2 }]
    const result: ToolResult = { isError: false, content: { notice: "n", data: { changed } }, untrusted: true }

    assert.strictEqual(cardsOf("silpo_sync_cart", result)[0]?._tag, "CartChange")
    assert.deepStrictEqual(cardsOf("silpo_sync_cart", ok({ changed: [] })), [])
  })

  it("shows an import job and a KitchenNote, and nothing for a failure", () => {
    assert.strictEqual(cardsOf("import_recipe_from_url", ok({ jobId: id }))[0]?._tag, "ImportJob")
    assert.strictEqual(cardsOf("update_kitchen_notes", ok({ id, text: "Без кропу" }))[0]?._tag, "KitchenNote")
    assert.deepStrictEqual(cardsOf("update_kitchen_notes", ok({ removed: id })), [])
    assert.deepStrictEqual(cardsOf("create_recipe", { isError: true, content: {}, untrusted: false }), [])
  })
})
