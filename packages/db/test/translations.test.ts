import { assert, describe, layer } from "@effect/vitest"
import { AggregateVersion, HouseholdId, MemberId, RecipeContent } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive,
  type TranslationKey,
  TranslationCache,
  TranslationCacheLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b12")
}

const varenyky = Schema.decodeUnknownSync(RecipeContent)({
  title: "Вареники з картоплею",
  locale: "uk",
  servings: 4,
  ingredients: [
    { name: "Борошно", amount: { quantity: 500, unit: "g" }, confidence: null, grams: null, nutrition: null },
    { name: "Картопля", amount: { quantity: 1, unit: "kg" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    { text: "Замісити тісто.", timerSeconds: null },
    { text: "Варити 5 хвилин.", timerSeconds: 300 }
  ]
})

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(RecipeRepositoryLive, TranslationCacheLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const who of [home, neighbour]) {
    yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
    `
  }
})

/** A Recipe of the home Household and the key of its English translation. */
const recipeWithKey = (translatorVersion = "1/glm-5.3-flash") =>
  as(
    home,
    Effect.gen(function* () {
      const recipes = yield* RecipeRepository
      const created = yield* recipes.create(varenyky).pipe(inApp)
      const key: TranslationKey = {
        recipeId: created.id,
        revisionId: created.revisionId,
        locale: "en",
        translatorVersion
      }
      return { created, key }
    })
  )

const english = {
  title: "Potato varenyky",
  ingredients: [{ name: "Flour" }, { name: "Potatoes" }],
  steps: [{ text: "Knead the dough." }, { text: "Boil for 5 minutes." }]
}

describe.skipIf(!hasTestDatabase)("TranslationCache", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () => seed)

    it.effect("read back what was written, field by field, and only for that version and locale", () =>
      Effect.gen(function* () {
        const { key } = yield* recipeWithKey()
        yield* as(
          home,
          Effect.gen(function* () {
            const cache = yield* TranslationCache
            assert.deepStrictEqual(yield* cache.read(key, ["title", "steps"]), {})
            yield* cache.write(key, { title: english.title })
            assert.deepStrictEqual(yield* cache.read(key, ["title", "steps"]), { title: english.title })
            yield* cache.write(key, { steps: english.steps })
            assert.deepStrictEqual(yield* cache.read(key, ["title", "ingredients", "steps"]), {
              title: english.title,
              steps: english.steps
            })
            // The first text stays: a second write of a field changes nothing.
            yield* cache.write(key, { title: "Something else" })
            assert.deepStrictEqual(yield* cache.read(key, ["title"]), { title: english.title })
            assert.deepStrictEqual(yield* cache.read({ ...key, translatorVersion: "2/glm-5.3-flash" }, ["title"]), {})
            assert.deepStrictEqual(yield* cache.read({ ...key, locale: "uk" }, ["title"]), {})
          })
        )
      })
    )

    it.effect("evict every field and version of one revision in one locale", () =>
      Effect.gen(function* () {
        const { key } = yield* recipeWithKey()
        yield* as(
          home,
          Effect.gen(function* () {
            const cache = yield* TranslationCache
            yield* cache.write(key, english)
            yield* cache.write({ ...key, translatorVersion: "0/older" }, { title: english.title })
            assert.isTrue(yield* cache.evict(key.recipeId, key.revisionId, "en"))
            assert.deepStrictEqual(yield* cache.read(key, ["title", "ingredients", "steps"]), {})
            assert.deepStrictEqual(yield* cache.read({ ...key, translatorVersion: "0/older" }, ["title"]), {})
          })
        )
      })
    )

    it.effect("neither read, write nor evict for another Household", () =>
      Effect.gen(function* () {
        const { key } = yield* recipeWithKey()
        yield* as(
          home,
          Effect.flatMap(Effect.service(TranslationCache), (cache) => cache.write(key, { title: english.title }))
        )
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const cache = yield* TranslationCache
            assert.deepStrictEqual(yield* cache.read(key, ["title"]), {})
            yield* cache.write(key, { steps: english.steps })
            assert.isFalse(yield* cache.evict(key.recipeId, key.revisionId, "en"))
          })
        )
        yield* as(
          home,
          Effect.gen(function* () {
            const cache = yield* TranslationCache
            assert.deepStrictEqual(yield* cache.read(key, ["title", "steps"]), { title: english.title })
          })
        )
      })
    )

    it.effect("serve nothing for a deleted Recipe, and drop translations when the revision is purged", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const { created, key } = yield* recipeWithKey()
        yield* as(
          home,
          Effect.gen(function* () {
            const cache = yield* TranslationCache
            const recipes = yield* RecipeRepository
            yield* cache.write(key, english)
            yield* recipes.remove(created.id, AggregateVersion.make(0)).pipe(inApp)
            assert.deepStrictEqual(yield* cache.read(key, ["title"]), {})
          })
        )
        yield* sql`UPDATE recipe_revisions SET content = NULL, purged_at = now() WHERE id = ${key.revisionId}`
        const left = yield* sql`SELECT 1 FROM recipe_translations WHERE revision_id = ${key.revisionId}`
        assert.strictEqual(left.length, 0)
      })
    )
  })
})
