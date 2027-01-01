import { assert, it } from "@effect/vitest"
import { type AgentEvent, SilpoProductId, ToolCard } from "@refood/domain"
import { McpTools, type ToolDefinition, type ToolResult } from "@refood/mcp-server"
import { Effect, Layer } from "effect"
import { callsTools, fakeThreads, says, scriptedModel, tags, world, describeEngines } from "./fakes.ts"

const tool = (name: string, readOnly: boolean): ToolDefinition => ({
  name,
  description: name,
  chatDescription: name,
  inputSchema: { type: "object" },
  scopes: [],
  readOnly,
  offeredTo: "both",
  risk: "none",
  proposable: false,
  heldAfterPhoto: false,
  execute: () => Effect.die(new Error("The fake runs tools itself"))
})

const found = (query: string) =>
  ToolCard.cases.Products.make({
    query,
    products: [{ productId: SilpoProductId.make(`sku-${query}`), title: query, price: 40, unit: "pcs", inStock: true }]
  })

const changed = ToolCard.cases.CartChange.make({
  diff: [{ productId: SilpoProductId.make("sku-milk"), from: 0, to: 2, unit: "pcs" }]
})

const names = ToolCard.cases.CartNames.make({
  products: [{ productId: SilpoProductId.make("tea"), title: "Tea" }]
})

const preview = { products: [{ productId: SilpoProductId.make("tea"), title: "Tea", inCart: 1 }] }

/** A Silpo that answers every search with one product, and whose cart can refuse to change. */
const silpo = (cart: "changes" | "fails" | "waits") => {
  const result = (cards: ToolResult["cards"], isError = false): ToolResult => ({
    isError,
    content: isError ? { error: "SilpoUnavailable" } : {},
    untrusted: false,
    cards
  })
  const answer = (name: string, input: unknown): ToolResult => {
    if (name === "silpo_sync_cart") {
      if (cart === "waits") {
        return { ...result([names], true), content: { error: "TaintedTurnToolRefused" }, cart: preview }
      }
      return cart === "changes" ? result([changed]) : result([], true)
    }
    return result([found(JSON.stringify(input).includes("eggs") ? "eggs" : "milk")])
  }
  return Layer.succeed(
    McpTools,
    McpTools.of({
      definitions: [tool("silpo_search_products", true), tool("silpo_sync_cart", false)],
      turn: (_member, use) =>
        use({
          call: (name, input) => Effect.sync(() => answer(name, input)),
          markUntrusted: Effect.void,
          markPhotos: () => Effect.void,
          recorded: Effect.succeedNone
        }),
      call: () => Effect.die(new Error("Outside clients don't go through the agent"))
    })
  )
}

const search = (query: string) => ["silpo_search_products", { query }] as const
const sync = ["silpo_sync_cart", { items: [] }] as const

const shownIn = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event._tag === "Card" ? [event.card._tag] : []))

const turn = (cart: "changes" | "fails" | "waits", ...scripts: readonly ReturnType<typeof says>[]) => {
  const threads = fakeThreads()
  const { run } = world({ model: scriptedModel(...scripts), mcp: silpo(cart), threads })
  return Effect.map(run("Milk and eggs"), (events) => ({
    events,
    kept: threads.messages.at(-1)?.cards.map(({ card }) => card._tag) ?? []
  }))
}

describeEngines("the cards of a turn", () => {
  it.effect("that reads and then writes are the change alone, also after many searches", () =>
    Effect.gen(function* () {
      const { events, kept } = yield* turn(
        "changes",
        callsTools(search("milk")),
        callsTools(search("eggs")),
        callsTools(sync),
        says("In the cart.")
      )

      assert.deepStrictEqual(shownIn(events), ["CartChange"])
      assert.deepStrictEqual(kept, ["CartChange"])
    })
  )

  it.effect("that only reads are what it found, shown once the answer is complete", () =>
    Effect.gen(function* () {
      const { events, kept } = yield* turn(
        "changes",
        callsTools(search("milk"), search("eggs")),
        says("Here they are.")
      )

      assert.deepStrictEqual(shownIn(events), ["Products", "Products"])
      assert.deepStrictEqual(kept, ["Products", "Products"])
      assert.deepStrictEqual(tags(events).slice(-4), ["TextDelta", "Card", "Card", "Done"])
    })
  )

  it.effect("still are what was looked up when the change did not happen", () =>
    Effect.gen(function* () {
      const { events } = yield* turn("fails", callsTools(search("milk")), callsTools(sync), says("It didn't work."))

      assert.deepStrictEqual(shownIn(events), ["Products"])
    })
  )

  it.effect("keep the names of a proposed cart change, sent before the proposal", () =>
    Effect.gen(function* () {
      const { events, kept } = yield* turn("waits", callsTools(sync), says("Tap to apply."))
      const order = tags(events).filter((tag) => tag === "Card" || tag === "Proposal")

      assert.deepStrictEqual(order, ["Card", "Proposal"])
      // What the proposal shows travels with it, to the client and into the thread.
      const proposal = events.find((event) => event._tag === "Proposal")
      assert.deepStrictEqual(proposal?.cart, preview)
      assert.deepStrictEqual(kept, ["CartNames", "Proposal"])
    })
  )

  it.effect("are shown when the model has no words for them", () =>
    Effect.gen(function* () {
      const { events, kept } = yield* turn("changes", callsTools(search("milk")), says(""))

      assert.strictEqual(events.at(-1)?._tag, "Done")
      assert.deepStrictEqual(kept, ["Products"])
    })
  )
})
