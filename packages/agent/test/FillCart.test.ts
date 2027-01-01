import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { callsTools, outcomes, says, scriptedModel, tags, world, describeEngines } from "./fakes.ts"
import { madeUpShop, madeUpSilpoSurface, productId, weekOfIngredients } from "./support/madeUpSilpo.ts"

const names = weekOfIngredients.map(([food]) => food)
const search = (queries: readonly string[]) => ["silpo_search_products", { queries }] as const
const fill = (from: number, to: number) =>
  [
    "silpo_sync_cart",
    { items: names.slice(from, to).map((_, index) => ({ productId: productId(from + index), quantity: 1 })) }
  ] as const

describeEngines("a week's shopping of 35 ingredients", () => {
  it.effect("fills the cart in one message, in parts, with four tool calls", () =>
    Effect.gen(function* () {
      assert.strictEqual(names.length, 35)
      const shop = madeUpShop()
      // One product was in the cart already, more of it than the week needs.
      shop.cart.set(productId(0), 5)
      const model = scriptedModel(
        callsTools(search(names.slice(0, 30))),
        callsTools(fill(0, 30)),
        callsTools(search(names.slice(30))),
        callsTools(fill(30, 35)),
        says("Усе в кошику.")
      )
      const { run } = world({ model, mcp: madeUpSilpoSurface(shop) })

      const events = yield* run("Поклади в кошик Сільпо все на тиждень")

      assert.deepStrictEqual(outcomes(events), [
        "silpo_search_products:succeeded",
        "silpo_sync_cart:succeeded",
        "silpo_search_products:succeeded",
        "silpo_sync_cart:succeeded"
      ])
      assert.strictEqual(tags(events).at(-1), "Done")
      assert.strictEqual(shop.cart.size, 35)
      assert.strictEqual(shop.cart.get(productId(0)), 5)
      assert.deepStrictEqual(shop.requests, { searches: 2, writes: 2 })
      // The Member sees how far it is after each part; the product already there was not put in.
      assert.deepStrictEqual(
        events.flatMap((event) => (event._tag === "Progress" ? [`${String(event.done)}/${String(event.total)}`] : [])),
        ["29/30", "29/35", "34/35"]
      )
    })
  )
})
