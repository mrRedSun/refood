import { assert, describe, it } from "@effect/vitest"
import { SilpoProductId } from "@refood/domain"
import { Effect, Option } from "effect"
import { dropsItems, McpTools, refusal, sourceOfUrl } from "../src/index.ts"
import { photoRefusal, type PhotosSeen } from "../src/Policy.ts"
import { mergeCartChanges } from "../src/McpTools.ts"
import { fakeTools, makeWorld } from "./support/Fakes.ts"

const tagOf = (result: ReturnType<typeof refusal>) => Option.getOrUndefined(Option.map(result, (value) => value._tag))

describe("scope and taint rules", () => {
  it("bounds an outside client by its scopes, and needs refood:destructive for anything risky", () => {
    const client = { _tag: "External", scopes: ["recipes:write", "kitchen-notes:write"] } as const
    assert.isTrue(Option.isNone(refusal(client, "update_recipe", ["recipes:write"], "none")))
    assert.strictEqual(tagOf(refusal(client, "silpo_sync_cart", ["silpo:cart"], "none")), "MissingScope")
    assert.strictEqual(tagOf(refusal(client, "delete_recipe", ["recipes:write"], "destructive")), "MissingScope")
    assert.strictEqual(
      tagOf(refusal(client, "update_kitchen_notes", ["kitchen-notes:write"], "memory")),
      "MissingScope"
    )
  })

  it("refuses destructive tools and KitchenNote writes once the agent's turn is marked", () => {
    const clean = { _tag: "Agent", tainted: false } as const
    const marked = { _tag: "Agent", tainted: true } as const
    assert.isTrue(Option.isNone(refusal(clean, "delete_recipe", ["recipes:write"], "destructive")))
    for (const risk of ["destructive", "memory"] as const) {
      assert.strictEqual(tagOf(refusal(marked, "tool", [], risk)), "TaintedTurnToolRefused")
    }
    assert.isTrue(Option.isNone(refusal(marked, "create_recipe", ["recipes:write"], "none")))
  })

  it("refuses an outbound request in a marked turn, without asking outside clients for more", () => {
    const marked = { _tag: "Agent", tainted: true } as const
    const client = { _tag: "External", scopes: ["import"] } as const
    assert.strictEqual(tagOf(refusal(marked, "import_recipe_from_url", ["import"], "egress")), "TaintedTurnToolRefused")
    assert.isTrue(Option.isNone(refusal(client, "import_recipe_from_url", ["import"], "egress")))
  })

  it("keeps the first and last quantity across a turn's cart changes", () => {
    const productId = SilpoProductId.make("milk")
    assert.deepStrictEqual(mergeCartChanges([{ productId, from: 0, to: 1 }], [{ productId, from: 1, to: 3 }]), [
      { productId, from: 0, to: 3 }
    ])
    assert.deepStrictEqual(mergeCartChanges([{ productId, from: 0, to: 1 }], [{ productId, from: 1, to: 0 }]), [])
  })

  it("treats a removed shopping line as destructive and video links as videos", () => {
    const item = (name: string) => ({ name, amount: Option.none() })
    assert.isTrue(dropsItems([item("Milk"), item("Salt")], [item("milk")]))
    assert.isFalse(dropsItems([item("Milk")], [item("milk "), item("Salt")]))
    assert.strictEqual(sourceOfUrl("https://youtu.be/abc")._tag, "Video")
    assert.strictEqual(sourceOfUrl("https://www.instagram.com/reel/abc/")._tag, "Video")
    assert.strictEqual(sourceOfUrl("https://notyoutube.com.example/x")._tag, "Page")
  })
})

describe("the photo rule", () => {
  const held = (photos: PhotosSeen, readOnly: boolean, proposable: boolean, heldAfterPhoto: boolean) =>
    Option.getOrUndefined(
      Option.map(
        photoRefusal(photos, { name: "tool", readOnly, proposable, heldAfterPhoto }, {}),
        (error) => error._tag
      )
    )

  it("lets reads run, and holds nothing in a turn without photos", () => {
    for (const photos of ["none", "earlier", "new"] as const) {
      assert.isUndefined(held(photos, true, false, false))
    }
    assert.isUndefined(held("none", false, true, true))
  })

  it("holds every change in the turn that receives photos, with a button where one can be made", () => {
    assert.strictEqual(held("new", false, true, false), "TaintedTurnToolRefused")
    assert.strictEqual(held("new", false, false, false), "PhotoTurnToolRefused")
  })

  it("holds only what a photo is likely to be about while an earlier one is still read", () => {
    assert.isUndefined(held("earlier", false, true, false))
    assert.strictEqual(held("earlier", false, true, true), "TaintedTurnToolRefused")
  })

  it.effect("names the tools that wait: every tool that changes something says how", () =>
    Effect.gen(function* () {
      const { definitions } = yield* McpTools
      assert.deepStrictEqual(
        definitions.filter((tool) => tool.heldAfterPhoto !== false).map((tool) => tool.name),
        ["mark_meal_slot", "update_pantry", "silpo_sync_cart"]
      )
    }).pipe(Effect.provide(fakeTools(makeWorld())))
  )

  it.effect("holds a meal's mark only when it says whether the meal was eaten, which moves Pantry food", () =>
    Effect.gen(function* () {
      const { definitions } = yield* McpTools
      const mark = definitions.find((tool) => tool.name === "mark_meal_slot")?.heldAfterPhoto
      const holds = (eaten: boolean | null) =>
        typeof mark === "function" &&
        mark({
          weekStart: "2026-12-28",
          slotId: "00000000-0000-4000-8000-000000000001",
          state: { _tag: "Uncooked" },
          eaten,
          reserve: null
        })
      assert.deepStrictEqual([holds(true), holds(false), holds(null)], [true, true, false])
    }).pipe(Effect.provide(fakeTools(makeWorld())))
  )
})

describe("the tool list", () => {
  it.effect("has no checkout, order, payment or personal tool, and object-rooted schemas", () =>
    Effect.gen(function* () {
      const { definitions } = yield* McpTools
      const names = definitions.map((tool) => tool.name)
      for (const name of names) {
        assert.notMatch(name, /checkout|order|pay|bonus|gift|address|delivery|profile|family|promo|timeslot/u)
      }
      assert.strictEqual(new Set(names).size, names.length)
      for (const tool of definitions) {
        assert.strictEqual(tool.inputSchema["type"], "object", tool.name)
      }
    }).pipe(Effect.provide(fakeTools(makeWorld())))
  )
})
