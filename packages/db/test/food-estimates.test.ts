import { assert, describe, layer } from "@effect/vitest"
import { type EstimatedFood, FoodKey } from "@refood/domain"
import { DateTime, Effect, Layer } from "effect"
import { FoodEstimateStore, FoodEstimateStoreLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const noon = DateTime.makeUnsafe("2027-01-01T12:00:00Z")
const later = (hours: number) => DateTime.add(noon, { hours })

const food = (name: string): EstimatedFood => ({
  key: FoodKey.make(name),
  name,
  figures: {
    per100g: { kcal: 200, proteinG: 10, fatG: 8, carbsG: 22 },
    gramsPerPiece: null,
    gramsPerMl: null,
    negligible: false
  }
})

const withStore = <A>(use: (store: FoodEstimateStore["Service"]) => Effect.Effect<A>) =>
  Effect.flatMap(FoodEstimateStore, use).pipe(Effect.provide(Layer.fresh(FoodEstimateStoreLive)))

describe.skipIf(!hasTestDatabase)("food estimates", () => {
  layer(TestDatabase)((it) => {
    it.effect("keeps answers, and waits longer after each refusal", () =>
      Effect.gen(function* () {
        const natto = FoodKey.make("натто")
        const yuzu = FoodKey.make("юдзу")
        const keys = [natto, yuzu]
        yield* withStore((store) => store.keep([food("натто")]))
        yield* withStore((store) => store.refuse([food("юдзу")], noon))
        assert.deepStrictEqual(yield* withStore((store) => store.answered(keys)), [food("натто")])
        assert.deepStrictEqual(yield* withStore((store) => store.settled(keys, noon)), new Set(keys))
        assert.deepStrictEqual(yield* withStore((store) => store.settled(keys, later(2))), new Set([natto]))
        for (const hours of [2, 20, 200]) {
          yield* withStore((store) => store.refuse([food("юдзу")], later(hours)))
        }
        assert.deepStrictEqual(yield* withStore((store) => store.settled(keys, later(300))), new Set(keys))
        assert.deepStrictEqual(yield* withStore((store) => store.settled(keys, later(10_000))), new Set([natto]))
        // A refusal never takes figures away.
        yield* withStore((store) => store.refuse([food("натто")], noon))
        assert.strictEqual((yield* withStore((store) => store.answered([natto]))).length, 1)
      })
    )

    it.effect("counts what is asked each day against the limit", () =>
      Effect.gen(function* () {
        const allow = (wanted: number, now = noon) => withStore((store) => store.allow(wanted, 25, now))
        assert.strictEqual(yield* allow(20), 20)
        assert.strictEqual(yield* allow(20), 5)
        assert.strictEqual(yield* allow(20), 0)
        assert.strictEqual(yield* allow(20, later(24)), 20)
      })
    )

    it.effect("forgets what nothing used for long", () =>
      Effect.gen(function* () {
        const kept = FoodKey.make("кеп")
        const gone = FoodKey.make("гон")
        yield* withStore((store) => store.keep([food("кеп"), food("гон")]))
        yield* withStore((store) => store.used([kept], later(1000), later(500)))
        const found = yield* withStore((store) => store.answered([kept, gone]))
        assert.deepStrictEqual(
          found.map(({ key }) => key),
          [kept]
        )
      })
    )
  })
})
