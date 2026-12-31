import { assert, describe, it, layer } from "@effect/vitest"
import { RecipeCatalogue } from "@refood/domain"
import { ConfigProvider, Effect, Fiber, Layer } from "effect"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { openCatalogueFile } from "../src/CatalogueFile.ts"
import { FoodComCatalogueLive, makeFoodComCatalogue } from "../src/FoodComCatalogue.ts"
import { catalogueFile, fixtureRecipes, temporaryDirectory } from "./support/CatalogueFixture.ts"

const catalogue = Effect.flatMap(catalogueFile(), (path) => makeFoodComCatalogue(path))

/** Changes the fixture file at `path` with a writable connection, to build rows the adapter must survive. */
const corrupt = (path: string, sql: string) => {
  const writable = new DatabaseSync(path)
  writable.exec(sql)
  writable.close()
}

/** One catalogue on the fixture file, shared by the tests of a `layer` block, so each does not start a worker. */
const SharedCatalogue = Layer.effect(RecipeCatalogue, catalogue)

const ids = (terms: string, limit = 3) =>
  Effect.gen(function* () {
    const results = yield* (yield* RecipeCatalogue).search(terms, limit)
    return results.map((recipe) => recipe.id)
  })

layer(SharedCatalogue)("FoodComCatalogue golden retrieval", (it) => {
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
        steps: ["Brown the chicken.", "Melt the butter with the spices.", "Simmer with the puree and cream."],
        imported: true,
        url: "https://recipes.example.com/103"
      })
      for (const recipe of results) {
        assert.deepStrictEqual(Object.keys(recipe), ["id", "title", "ingredients", "steps", "imported", "url"])
      }
    }).pipe(Effect.scoped)
  )

  it.effect("leave out a source that is not a web address", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      corrupt(path, "UPDATE recipes SET url = 'javascript:alert(1)' WHERE id = 103")
      const [first] = yield* (yield* makeFoodComCatalogue(path)).search("butter chicken", 1)
      assert.isDefined(first)
      assert.strictEqual(first.id, 103)
      assert.isTrue(first.imported)
      assert.notProperty(first, "url")
    }).pipe(Effect.scoped)
  )
})

layer(SharedCatalogue)("FoodComCatalogue limits", (it) => {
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
      const database = yield* Effect.acquireRelease(
        Effect.sync(() => openCatalogueFile(path)),
        (database) =>
          Effect.sync(() => {
            database.close()
          })
      )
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

  it.effect("skips a row that does not parse and returns the rest", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      corrupt(path, "UPDATE recipes SET ingredients = 'butter, flour' WHERE id = 104")
      const results = yield* (yield* makeFoodComCatalogue(path)).search("butter", 3)
      assert.deepStrictEqual(
        results.map((recipe) => recipe.id),
        [105, 103]
      )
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

describe("FoodComCatalogue worker", () => {
  const hangingWorker = new URL("./support/HangingCatalogueWorker.ts", import.meta.url)

  it.live("stops a search that overruns its timeout, without blocking this thread, and replaces the worker", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      const catalogue = yield* makeFoodComCatalogue(path, { timeout: "300 millis", worker: hangingWorker })
      const hung = yield* Effect.forkChild(Effect.flip(catalogue.search("hang", 3)))
      // The worker spins, yet this thread keeps running timers.
      const started = Date.now()
      yield* Effect.sleep("20 millis")
      assert.isBelow(Date.now() - started, 250)
      const error = yield* Fiber.join(hung)
      assert.strictEqual(error._tag, "CatalogueUnavailable")
      // The spinning worker would never answer again, so an answer comes from a new one.
      const results = yield* catalogue.search("soup", 3)
      assert.deepStrictEqual(
        results.map((recipe) => recipe.id),
        [1]
      )
    }).pipe(Effect.scoped)
  )

  it.live("answers searches made at the same time, one after another", () =>
    Effect.gen(function* () {
      const path = yield* catalogueFile()
      const catalogue = yield* makeFoodComCatalogue(path)
      const results = yield* Effect.forEach(
        ["tomatoes", "butter", "egg", "durian"],
        (terms) => catalogue.search(terms, 3),
        {
          concurrency: "unbounded"
        }
      )
      assert.deepStrictEqual(
        results.map((found) => found.map((recipe) => recipe.id)),
        [[101, 102, 111], [105, 104, 103], [106, 107, 111], []]
      )
    }).pipe(Effect.scoped)
  )
})
