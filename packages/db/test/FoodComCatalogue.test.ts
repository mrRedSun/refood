import { assert, describe, it } from "@effect/vitest"
import { RecipeCatalogue } from "@refood/domain"
import { ConfigProvider, Effect, Layer } from "effect"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { FoodComCatalogueLive, makeFoodComCatalogue, openCatalogueDatabase } from "../src/FoodComCatalogue.ts"
import { catalogueFile, fixtureRecipes, temporaryDirectory } from "./support/CatalogueFixture.ts"

const catalogue = Effect.flatMap(catalogueFile(), makeFoodComCatalogue)

const ids = (terms: string, limit = 3) =>
  Effect.gen(function* () {
    const results = yield* (yield* catalogue).search(terms, limit)
    return results.map((recipe) => recipe.id)
  }).pipe(Effect.scoped)

describe("FoodComCatalogue golden retrieval", () => {
  // Expected top results on the fixture, best first. v1 returned nothing for the first five:
  // it compared "tomatoe" with "tomato", and dropped "butter", "egg" and "eggs" as stopwords.
  const golden: readonly (readonly [string, readonly number[]])[] = [
    ["tomatoes", [101, 102, 111]],
    ["tomato", [101, 102, 111]],
    ["butter", [105, 104, 103]],
    ["egg", [106, 107, 111]],
    ["eggs", [106, 107, 111]],
    // Recipes holding every term come first.
    ["butter chicken", [103, 108, 105]],
    ["chicken with garlic and lemon", [108, 105, 103]],
    ["Egg fried rice", [107, 109, 106]]
  ]

  for (const [terms, expected] of golden) {
    it.effect(`"${terms}"`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* ids(terms), expected)
      })
    )
  }

  it.effect("folds singular and plural to the same results", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ids("tomatoes", 10), yield* ids("tomato", 10))
      assert.deepStrictEqual(yield* ids("eggs", 10), yield* ids("egg", 10))
    })
  )

  it.effect("returns nothing for words outside the catalogue or only stopwords", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ids("durian"), [])
      assert.deepStrictEqual(yield* ids("how to make the best"), [])
      assert.deepStrictEqual(yield* ids(""), [])
    })
  )

  it.effect("treats FTS5 syntax in the input as plain words", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ids(`"egg* -rice"`), yield* ids("egg rice"))
      assert.deepStrictEqual(yield* ids("NEAR(egg rice)"), yield* ids("near egg rice"))
      assert.deepStrictEqual(yield* ids(`title:x OR {steps}: ") ^d`), [])
    })
  )
})

describe("FoodComCatalogue results", () => {
  it.effect("carry ingredient names and the method, never amounts", () =>
    Effect.gen(function* () {
      const results = yield* (yield* catalogue).search("butter chicken", 3)
      const [first] = results
      assert.isDefined(first)
      assert.deepStrictEqual(first, {
        id: 103,
        title: "Butter Chicken",
        ingredients: ["chicken thighs", "butter", "tomato puree", "garam masala", "cream", "ginger"],
        steps: ["Brown the chicken.", "Melt the butter with the spices.", "Simmer with the puree and cream."]
      })
      for (const recipe of results) assert.deepStrictEqual(Object.keys(recipe), ["id", "title", "ingredients", "steps"])
    }).pipe(Effect.scoped)
  )

  it.effect("are bounded by the limit, and by ten whatever the limit", () =>
    Effect.gen(function* () {
      const broad = "tomato butter egg chicken rice lemon garlic onion honey lentils mushrooms"
      assert.strictEqual((yield* ids(broad, 1)).length, 1)
      assert.strictEqual((yield* ids(broad, 50)).length, 10)
      assert.strictEqual((yield* ids(broad, 10)).length, 10)
      assert.deepStrictEqual(yield* ids(broad, 0), [])
      assert.deepStrictEqual(yield* ids(broad, -1), [])
      assert.isTrue(fixtureRecipes.length > 10)
    })
  )
})

describe("FoodComCatalogue file", () => {
  it.effect("is opened read-only, so writes fail and the file is unchanged", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      const database = yield* openCatalogueDatabase(path)
      for (const statement of [
        "INSERT INTO metadata VALUES('owner','someone')",
        "DELETE FROM recipes",
        "UPDATE recipes SET title = 'Changed'",
        "INSERT INTO recipe_fts(recipe_fts) VALUES('rebuild')",
        "CREATE TABLE extra(x)"
      ]) {
        assert.throws(() => {
          database.exec(statement)
        }, /readonly/)
      }
      const results = yield* (yield* makeFoodComCatalogue(path)).search("butter", 10)
      assert.strictEqual(results.length, 3)
    }).pipe(Effect.scoped)
  )

  it.effect("fails with CatalogueUnavailable when the file is missing, and does not create it", () =>
    Effect.gen(function* () {
      const path = join(yield* temporaryDirectory, "missing.sqlite")
      const error = yield* Effect.flip(makeFoodComCatalogue(path))
      assert.strictEqual(error._tag, "CatalogueUnavailable")
      assert.isFalse(existsSync(path))
    }).pipe(Effect.scoped)
  )

  it.effect("fails with CatalogueUnavailable when the file is not a catalogue", () =>
    Effect.gen(function* () {
      const path = join(yield* temporaryDirectory, "notes.sqlite")
      writeFileSync(path, "not a database")
      const error = yield* Effect.flip(makeFoodComCatalogue(path))
      assert.strictEqual(error._tag, "CatalogueUnavailable")
    }).pipe(Effect.scoped)
  )

  it.effect("fails with CatalogueUnavailable when the catalogue is not ready", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile({ metadata: { schema_version: "1", status: "importing" } })
      const error = yield* Effect.flip(makeFoodComCatalogue(path))
      assert.strictEqual(error._tag, "CatalogueUnavailable")
    }).pipe(Effect.scoped)
  )

  it.effect("fails a search with CatalogueUnavailable when a row does not parse", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      const writable = new DatabaseSync(path)
      writable.exec("UPDATE recipes SET ingredients = 'butter, flour' WHERE id = 104")
      writable.close()
      const error = yield* Effect.flip((yield* makeFoodComCatalogue(path)).search("cookies", 3))
      assert.strictEqual(error._tag, "CatalogueUnavailable")
    }).pipe(Effect.scoped)
  )

  it.effect("is read from REFOOD_CATALOGUE_PATH by the live layer", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      const config = ConfigProvider.layer(ConfigProvider.fromUnknown({ REFOOD_CATALOGUE_PATH: path }))
      const results = yield* Effect.gen(function* () {
        return yield* (yield* RecipeCatalogue).search("tomatoes", 3)
      }).pipe(Effect.provide(FoodComCatalogueLive.pipe(Layer.provide(config))))
      assert.deepStrictEqual(
        results.map((recipe) => recipe.id),
        [101, 102, 111]
      )
    }).pipe(Effect.scoped)
  )
})
