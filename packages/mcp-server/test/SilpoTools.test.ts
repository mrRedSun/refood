import { assert, describe, it } from "@effect/vitest"
import { SilpoProductId } from "@refood/domain"
import type { SilpoProduct, SilpoSession } from "@refood/silpo"
import { Effect, Schema } from "effect"
import { McpTools, untrustedMarker } from "../src/index.ts"
import { fakeTools, home, makeWorld, milk, type World } from "./support/Fakes.ts"

const scopes = ["silpo:cart"] as const

const product = (name: string, overrides: Partial<SilpoProduct> = {}): SilpoProduct => ({
  id: SilpoProductId.make(`id-${name}`),
  title: name,
  slug: `${name}-slug`,
  price: 40,
  displayPrice: 40,
  oldPrice: null,
  unit: "400г",
  displayRatio: "400г",
  weighted: false,
  step: 1,
  stock: 5,
  inStock: true,
  companyId: "company",
  branchId: "branch",
  image: "https://img.example/1.png",
  specialPrices: null,
  externalProductId: 1,
  ...overrides
})

const Data = Schema.Struct({
  data: Schema.Struct({
    results: Schema.Array(
      Schema.Struct({ query: Schema.String, offers: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) })
    )
  })
})
const resultsOf = (content: Schema.Json) => Schema.decodeUnknownSync(Data)(content).data.results

const run = <A, E>(world: World, effect: Effect.Effect<A, E, McpTools>, session: Partial<SilpoSession>) =>
  effect.pipe(Effect.provide(fakeTools(world, session)))

describe("searching Silpo for many products at once", () => {
  it.effect("asks Silpo once and answers each query with a few short offers, one card each", () => {
    const asked: { queries: readonly string[]; limit: number }[] = []
    return run(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const result = yield* tools.call(home, scopes, "silpo_search_products", {
          queries: ["молоко", "нема", "буряк", "молоко"]
        })

        assert.deepStrictEqual(asked, [{ queries: ["молоко", "нема", "буряк"], limit: 4 }])
        assert.deepStrictEqual(resultsOf(result.content), [
          {
            query: "молоко",
            offers: [
              {
                id: "id-milk",
                title: "milk",
                price: 40,
                size: "400г",
                stock: 5,
                packSize: { quantity: 400, unit: "g" }
              }
            ]
          },
          { query: "нема", offers: [] },
          {
            query: "буряк",
            offers: [
              { id: "id-beet", title: "beet", price: 20, weighted: true, step: 0.1, stock: 5 },
              {
                id: "id-old",
                title: "old",
                price: 40,
                size: "10шт",
                stock: 0,
                inStock: false,
                oldPrice: 55,
                packSize: { quantity: 10, unit: "piece" }
              }
            ]
          }
        ])
        assert.deepStrictEqual(
          result.cards.map((card) => (card._tag === "Products" ? card.query : card._tag)),
          ["молоко", "буряк"]
        )
        assert.isTrue(result.untrusted)
      }),
      {
        searchProductsBatch: (queries, limit) =>
          Effect.sync(() => {
            asked.push({ queries, limit })
            const found: Readonly<Record<string, readonly SilpoProduct[]>> = {
              молоко: [product("milk")],
              буряк: [
                product("beet", { weighted: true, step: 0.1, price: 20, displayRatio: "100г" }),
                product("old", { oldPrice: 55, displayRatio: "10шт", stock: 0, inStock: false })
              ]
            }
            return { found: queries.map((query) => found[query] ?? []), slotPassed: false }
          })
      }
    )
  })

  it.effect("gives the slug, which details need, only when one product is searched", () =>
    run(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const result = yield* tools.call(home, scopes, "silpo_search_products", { queries: ["молоко"] })
        const many = yield* tools.call(home, scopes, "silpo_search_products", { queries: ["молоко", "кефір"] })

        assert.include(JSON.stringify(result.content), "milk-slug")
        assert.notInclude(JSON.stringify(many.content), "milk-slug")
      }),
      {
        searchProductsBatch: (queries) =>
          Effect.succeed({ found: queries.map(() => [product("milk")]), slotPassed: false })
      }
    )
  )

  it.effect("takes at most thirty queries", () =>
    run(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const queries = Array.from({ length: 31 }, (_, index) => `q${String(index)}`)
        const result = yield* tools.call(home, scopes, "silpo_search_products", { queries })
        assert.isTrue(result.isError)
      }),
      {}
    )
  )
})

describe("filling the cart", () => {
  const filled = (items: readonly { productId: string; quantity: number }[]) =>
    Effect.flatMap(McpTools, (tools) => tools.call(home, scopes, "silpo_sync_cart", { items }))

  it.effect("only raises, adds up one product named twice, and says what it left as it was", () => {
    const world = makeWorld()
    world.cart.set(milk, 5)
    const bread = SilpoProductId.make("bread")
    return run(
      world,
      Effect.gen(function* () {
        const result = yield* filled([
          { productId: milk, quantity: 2 },
          { productId: bread, quantity: 1 },
          { productId: bread, quantity: 2 }
        ])

        assert.isFalse(result.isError)
        assert.deepStrictEqual(Object.fromEntries(world.cart), { [milk]: 5, bread: 3 })
        assert.deepStrictEqual(result.content, {
          notice: untrustedMarker,
          data: {
            changed: [{ productId: "bread", from: 0, to: 3 }],
            notApplied: [],
            verified: true,
            keptMore: [{ productId: milk, inCart: 5, asked: 2 }]
          }
        })
      }),
      {}
    )
  })

  it.effect("removes nothing for a quantity of zero", () => {
    const world = makeWorld()
    world.cart.set(milk, 5)
    return run(
      world,
      Effect.gen(function* () {
        yield* filled([{ productId: milk, quantity: 0 }])
        assert.strictEqual(world.cart.get(milk), 5)
        assert.strictEqual(world.checkpoints.size, 0)
      }),
      {}
    )
  })

  it.effect("sends the company and branch of a product it searched, which the model need not repeat", () => {
    const sent: unknown[] = []
    return run(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.call(home, scopes, "silpo_search_products", { queries: ["молоко"] })
        yield* tools.call(home, scopes, "silpo_sync_cart", { items: [{ productId: "id-milk", quantity: 1 }] })
        assert.deepStrictEqual(sent, [[["id-milk", { companyId: "company", branchId: "branch" }]]])
      }),
      {
        searchProductsBatch: (queries) =>
          Effect.succeed({ found: queries.map(() => [product("milk")]), slotPassed: false }),
        applyCartChanges: (_wanted, meta) =>
          Effect.sync(() => {
            sent.push([...(meta ?? [])])
            return { changed: [], notApplied: [], verified: true }
          })
      }
    )
  })
})

describe("a cart change that waits for a tap", () => {
  const proposed = (productIds: readonly string[]) =>
    Effect.flatMap(McpTools, (tools) =>
      tools.turn(home, (session) =>
        Effect.gen(function* () {
          yield* session.call("silpo_search_products", { queries: ["молоко"] })
          yield* session.markUntrusted
          return yield* session.call("silpo_sync_cart", {
            items: productIds.map((productId) => ({ productId, quantity: 1 })),
            mode: "set"
          })
        })
      )
    )
  /** A cart that holds more than is asked for, so the change lowers it and waits. */
  const lowering = () => {
    const world = makeWorld()
    world.cart.set(SilpoProductId.make("id-milk"), 5)
    return world
  }
  const searched = {
    searchProductsBatch: (queries: readonly string[]) =>
      Effect.succeed({ found: queries.map(() => [product("milk")]), slotPassed: false })
  }

  it.effect("carries the name of a product only a search answered with, and writes nothing", () => {
    const world = lowering()
    return run(
      world,
      Effect.gen(function* () {
        const result = yield* proposed(["id-milk"])

        assert.include(JSON.stringify(result.content), "TaintedTurnToolRefused")
        assert.deepStrictEqual(result.cards, [
          { _tag: "CartNames", products: [{ productId: SilpoProductId.make("id-milk"), title: "milk" }] }
        ])
        assert.deepStrictEqual([...world.cart.values()], [5])
        // What the Member is shown: the offer as Silpo gave it, and what the cart holds now.
        assert.deepStrictEqual(result.cart, {
          products: [
            {
              productId: SilpoProductId.make("id-milk"),
              title: "milk",
              offer: {
                weighted: false,
                price: 40,
                inStock: true,
                stock: 5,
                size: "400г",
                image: "https://img.example/1.png"
              },
              inCart: 5
            }
          ]
        })
      }),
      searched
    )
  })

  it.effect("is not proposed while a product of it has no name", () =>
    run(
      lowering(),
      Effect.gen(function* () {
        const result = yield* proposed(["id-milk", "id-unknown"])

        assert.isTrue(result.isError)
        assert.include(JSON.stringify(result.content), "ProposalUnnamed")
        assert.include(JSON.stringify(result.content), "id-unknown")
        assert.deepStrictEqual(result.cards, [])
      }),
      searched
    )
  )
})

describe("naming the cart's lines after a restart", () => {
  it.effect("looks a line up by the article code the cart gives, and takes its bare name otherwise", () => {
    const coded = SilpoProductId.make("id-milk")
    const bare = SilpoProductId.make("id-bare")
    return run(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const result = yield* tools.call(home, scopes, "silpo_get_cart", {})

        assert.deepStrictEqual(result.content, {
          notice: untrustedMarker,
          data: [
            { productId: "id-milk", quantity: 2, title: "milk", unit: "pcs", packSize: "400 g" },
            { productId: "id-bare", quantity: 1, title: "Сир" }
          ]
        })
      }),
      {
        readCartLines: Effect.succeed([
          { productId: coded, quantity: 2, code: 7 },
          { productId: bare, quantity: 1, title: "Сир" }
        ]),
        searchProductsBatch: (queries) =>
          Effect.succeed({
            found: queries.map((query) => (query === "7" ? [product("milk")] : [])),
            slotPassed: false
          })
      }
    )
  })
})
