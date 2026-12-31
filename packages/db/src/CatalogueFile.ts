import { Schema } from "effect"
import { DatabaseSync, type SQLOutputValue } from "node:sqlite"
import { boundedLimit, catalogueTerms, matchAll, matchAny } from "./CatalogueQuery.ts"

// v1's Food.com catalogue file, read synchronously with `node:sqlite`. Only the catalogue's worker
// thread (FoodComCatalogueWorker.ts) calls this module, so its blocking reads never run on the
// app's own thread.
//
// The file's schema is v1's, as telegram-recipe-bot's tools/catalog/build.py writes it, used as
// is: `metadata(key, value)`, `recipes(id, title, ingredients, steps, url, dataset, license,
// fingerprint)` with JSON arrays in `ingredients` and `steps`, and the external-content FTS5 table
// `recipe_fts(title, ingredients)` tokenized with `porter unicode61`.

/** The catalogue file's schema version that this module reads. */
const schemaVersion = "1"

/**
 * Title matches count eight times as much as ingredient matches, as in v1. Ties go to the lower
 * id, so results are stable.
 */
const searchSql = `
  SELECT r.id AS id, r.title AS title, r.ingredients AS ingredients, r.steps AS steps, r.url AS url
  FROM recipe_fts JOIN recipes r ON r.id = recipe_fts.rowid
  WHERE recipe_fts MATCH ?
  ORDER BY bm25(recipe_fts, 8.0, 1.0), r.id
  LIMIT ?
`

const Metadata = Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String }))
const isMetadata = Schema.is(Metadata)

/**
 * Opens the file read-only, or throws when it is missing, is not a catalogue, or is not ready. It
 * is never created, and SQLite refuses every write on the connection. Extensions stay off.
 *
 * `timeout` is SQLite's busy timeout, which applies only while another connection holds a write
 * lock. Nobody writes this file, so it never applies; it is not a query timeout (the catalogue's
 * own per-search timeout is).
 */
export const openCatalogueFile = (path: string): DatabaseSync => {
  const database = new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 1_000 })
  try {
    const rows: unknown = database.prepare("SELECT key, value FROM metadata").all()
    const metadata = new Map(isMetadata(rows) ? rows.map((row) => [row.key, row.value]) : [])
    if (metadata.get("schema_version") !== schemaVersion || metadata.get("status") !== "ready") {
      throw new Error("the file is not a ready catalogue of schema version 1")
    }
    return database
  } catch (error) {
    database.close()
    throw error
  }
}

export type SqlRow = Record<string, SQLOutputValue>

/**
 * The search over an open catalogue file: the rows SQLite returns, best first, unparsed. Recipes
 * holding every term come first; recipes holding some of them fill what is left.
 */
export const makeCatalogueSearch = (database: DatabaseSync) => {
  const statement = database.prepare(searchSql)
  const query = (match: string, limit: number) => statement.all(match, limit)
  return (terms: string, limit: number): readonly SqlRow[] => {
    const wanted = boundedLimit(limit)
    const words = catalogueTerms(terms)
    if (wanted === 0 || words.length === 0) return []
    const all = query(matchAll(words), wanted)
    // Twice as many as wanted, so enough remain after removing the rows `all` already holds.
    const some = all.length < wanted && words.length > 1 ? query(matchAny(words), wanted * 2) : []
    const seen = new Set(all.map((row) => row["id"]))
    return [...all, ...some.filter((row) => !seen.has(row["id"]))].slice(0, wanted)
  }
}
