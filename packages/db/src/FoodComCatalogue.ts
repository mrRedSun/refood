import { type CatalogueRecipe, CatalogueUnavailable, RecipeCatalogue } from "@refood/domain"
import { Config, Effect, Layer, Schema, type Scope } from "effect"
import { DatabaseSync } from "node:sqlite"
import { boundedLimit, catalogueTerms, matchAll, matchAny } from "./CatalogueQuery.ts"

// RecipeCatalogue over v1's Food.com SQLite file (built by telegram-recipe-bot's
// tools/catalog/build.py), opened read-only in process. The file's schema is used as is:
// `metadata(key, value)`, `recipes(id, title, ingredients, steps, url, dataset, license,
// fingerprint)` with JSON arrays in `ingredients` and `steps`, and the external-content FTS5
// table `recipe_fts(title, ingredients)` tokenized with `porter unicode61`.

/** The catalogue file's schema version that this adapter reads. */
const schemaVersion = "1"

/** v1's builder keeps at most 40 ingredients and 30 steps per recipe; the same bounds hold here. */
const maxIngredients = 40
const maxSteps = 30

/**
 * Title matches count eight times as much as ingredient matches, as in v1. Ties go to the lower
 * id, so results are stable.
 */
const searchSql = `
  SELECT r.id AS id, r.title AS title, r.ingredients AS ingredients, r.steps AS steps
  FROM recipe_fts JOIN recipes r ON r.id = recipe_fts.rowid
  WHERE recipe_fts MATCH ?
  ORDER BY bm25(recipe_fts, 8.0, 1.0), r.id
  LIMIT ?
`

const Metadata = Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String }))

/** A row of `searchSql`. Amounts are absent from the file, so none can be read. */
const Row = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  ingredients: Schema.fromJsonString(Schema.Array(Schema.NonEmptyString)),
  steps: Schema.fromJsonString(Schema.Array(Schema.String))
})
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row))
const decodeMetadata = Schema.decodeUnknownEffect(Metadata)

const unavailable = (cause: unknown) => new CatalogueUnavailable({ cause })

/** Fails unless the file's metadata says it is a finished catalogue of the schema version read here. */
const checkReady = (database: DatabaseSync): Effect.Effect<void, CatalogueUnavailable> =>
  Effect.try({ try: () => database.prepare("SELECT key, value FROM metadata").all(), catch: unavailable }).pipe(
    Effect.flatMap((rows) => Effect.mapError(decodeMetadata(rows), unavailable)),
    Effect.flatMap((rows) => {
      const metadata = new Map(rows.map((row) => [row.key, row.value]))
      return metadata.get("schema_version") === schemaVersion && metadata.get("status") === "ready"
        ? Effect.void
        : Effect.fail(new CatalogueUnavailable({ cause: "the file is not a ready catalogue of schema version 1" }))
    })
  )

/**
 * Opens the catalogue file read-only for the life of the scope. The file is never created, and
 * SQLite refuses every write on the connection. Fails with `CatalogueUnavailable` when the file is
 * missing, is not a catalogue, or is not ready.
 */
export const openCatalogueDatabase = (path: string): Effect.Effect<DatabaseSync, CatalogueUnavailable, Scope.Scope> =>
  Effect.gen(function* () {
    const database = yield* Effect.acquireRelease(
      Effect.try({
        try: () => new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 1_000 }),
        catch: unavailable
      }),
      (database) =>
        Effect.sync(() => {
          database.close()
        })
    )
    yield* checkReady(database)
    return database
  })

/** The `RecipeCatalogue` service over an open catalogue database. */
export const makeFoodComCatalogue = (
  path: string
): Effect.Effect<RecipeCatalogue["Service"], CatalogueUnavailable, Scope.Scope> =>
  Effect.gen(function* () {
    const database = yield* openCatalogueDatabase(path)
    const statement = yield* Effect.try({ try: () => database.prepare(searchSql), catch: unavailable })

    const query = (match: string, limit: number) =>
      Effect.try({ try: () => statement.all(match, limit), catch: unavailable }).pipe(
        Effect.flatMap((rows) => Effect.mapError(decodeRows(rows), unavailable))
      )

    const search = Effect.fn("RecipeCatalogue.search")(function* (terms: string, limit: number) {
      const wanted = boundedLimit(limit)
      const words = catalogueTerms(terms)
      if (wanted === 0 || words.length === 0) return []
      // Recipes holding every term come first; recipes holding some of them fill what is left.
      const all = yield* query(matchAll(words), wanted)
      const some = all.length < wanted && words.length > 1 ? yield* query(matchAny(words), wanted * 2) : []
      const seen = new Set(all.map((row) => row.id))
      const rows = [...all, ...some.filter((row) => !seen.has(row.id))].slice(0, wanted)
      return rows.map((row): CatalogueRecipe => ({
        id: row.id,
        title: row.title,
        ingredients: row.ingredients.slice(0, maxIngredients),
        steps: row.steps.slice(0, maxSteps)
      }))
    })

    return RecipeCatalogue.of({ search })
  })

/**
 * `RecipeCatalogue` over the Food.com file at `REFOOD_CATALOGUE_PATH`, open while the layer lives.
 * Only an app's entry point provides this layer.
 */
export const FoodComCatalogueLive = Layer.effect(
  RecipeCatalogue,
  Effect.gen(function* () {
    const path = yield* Config.String("REFOOD_CATALOGUE_PATH")
    return yield* makeFoodComCatalogue(path)
  })
)
