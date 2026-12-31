import { assert, describe, it } from "@effect/vitest"
import { PositiveQuantity, ProductMatcher, ShoppingListItem, ShoppingListItemId, SilpoProductId } from "@refood/domain"
import { type SilpoProduct, type SilpoSession, SilpoUnavailable } from "@refood/silpo"
import { Deferred, Effect, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"
import { matchItems } from "../src/index.ts"

const product = (id: string, inStock = true): SilpoProduct => ({
  id: SilpoProductId.make(id),
  title: `Рис ${id}`,
  slug: id,
  price: 50,
  displayPrice: 50,
  oldPrice: null,
  unit: "1кг",
  displayRatio: "1кг",
  weighted: false,
  step: 1,
  stock: inStock ? 10 : 0,
  inStock,
  companyId: null,
  branchId: null,
  image: null,
  specialPrices: null,
  externalProductId: null
})

const rice: ShoppingListItem = {
  id: ShoppingListItemId.make("00000000-0000-4000-8000-000000000001"),
  name: "Rice",
  amount: Option.some({ quantity: PositiveQuantity.make(500), unit: "g" }),
  checked: false,
  source: "plan"
}

/** A matcher that judges the products at `fits` to be the food, best first. */
const matcher = (fits: readonly number[]) =>
  ProductMatcher.of({
    searches: (lines) =>
      Effect.succeed(lines.map(() => Option.some({ queries: ["рис"], gramsPerPiece: Option.none() }))),
    judge: (lines) => Effect.succeed(lines.map(() => Option.some(fits)))
  })

type Shop = Pick<SilpoSession, "readCart" | "searchProductsBatch">

const shop = (products: readonly SilpoProduct[], readCart: Shop["readCart"]): Shop => ({
  searchProductsBatch: (queries) => Effect.succeed({ found: queries.map(() => products), slotPassed: false }),
  readCart
})

const holding = (...ids: readonly string[]): Shop["readCart"] =>
  Effect.succeed(new Map(ids.map((id) => [SilpoProductId.make(id), 1])))

const suggested = (products: readonly SilpoProduct[], fits: readonly number[], cart: Shop["readCart"]) =>
  matchItems([rice], shop(products, cart)).pipe(
    Effect.provideService(ProductMatcher, matcher(fits)),
    Effect.map(([match]) => {
      const suggestion = Option.getOrUndefined(match?.suggestion ?? Option.none())
      const found: {
        readonly product: string | undefined
        readonly substituted: boolean | undefined
        readonly candidates: readonly string[] | undefined
      } = {
        product: suggestion?.productId,
        substituted: suggestion?.substituted,
        candidates: match?.candidates.map((candidate) => candidate.productId)
      }
      return found
    })
  )

const three = [product("a"), product("b"), product("c")]

describe("matching against the cart", () => {
  it.effect("suggests the fitting product that the cart holds, ahead of the judge's first", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* suggested(three, [0, 1], holding("b")), {
        product: "b",
        substituted: false,
        candidates: ["b", "a"]
      })
    })
  )

  it.effect("never suggests what the cart holds when it was not judged to fit", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* suggested(three, [0, 1], holding("c"))).candidates, ["a", "b"])
    })
  )

  it.effect("keeps the judge's order between two products in the cart", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* suggested(three, [2, 0, 1], holding("a", "b"))).candidates, ["a", "b", "c"])
    })
  )

  it.effect("does not put a sold out product ahead just because the cart holds it", () =>
    Effect.gen(function* () {
      const match = yield* suggested([product("a"), product("b", false)], [0, 1], holding("b"))
      assert.deepStrictEqual(match, { product: "a", substituted: false, candidates: ["a", "b"] })
    })
  )

  it.effect("offers what the cart holds even when it ranks below the products judged", () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 14 }, (_, index) => product(String(index)))
      // The thirteenth of fourteen is past the cut, so it is judged as the extra one.
      assert.strictEqual((yield* suggested(many, [0, 12], holding("12"))).product, "12")
    })
  )

  it.effect("suggests as before when the cart cannot be read", () =>
    Effect.gen(function* () {
      const failed = Effect.fail(new SilpoUnavailable({ reason: "Network" }))
      assert.strictEqual((yield* suggested(three, [0, 1], failed)).product, "a")
    })
  )

  it.effect("gives up on a silent cart after five seconds", () =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(suggested(three, [0, 1], Effect.never))
      yield* TestClock.adjust("5 seconds")
      assert.strictEqual((yield* Fiber.join(waiting)).product, "a")
    })
  )

  it.effect("reads the cart while the model writes the search words", () =>
    Effect.gen(function* () {
      const reading = yield* Deferred.make<boolean>()
      const asking = yield* Deferred.make<boolean>()
      // Each waits for the other to have started, so one after the other would never finish.
      const cart = Deferred.succeed(reading, true).pipe(
        Effect.andThen(Deferred.await(asking)),
        Effect.andThen(holding("b"))
      )
      const ready = matcher([0, 1])
      const slow = ProductMatcher.of({
        ...ready,
        searches: (lines) =>
          Deferred.succeed(asking, true).pipe(
            Effect.andThen(Deferred.await(reading)),
            Effect.andThen(ready.searches(lines))
          )
      })
      const [match] = yield* matchItems([rice], shop(three, cart)).pipe(Effect.provideService(ProductMatcher, slow))
      assert.strictEqual(match?.candidates[0]?.productId, SilpoProductId.make("b"))
    })
  )
})
