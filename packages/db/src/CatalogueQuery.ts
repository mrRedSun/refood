// Pure FTS5 query building for the Food.com catalogue. The index tokenizes with
// `porter unicode61`, so stemming (tomatoes -> tomato, eggs -> egg) happens inside SQLite; this
// module only picks the words and quotes them.

/** The most terms a query keeps, so one search cannot fan out over the whole index. */
export const maxTerms = 16

/** The most recipes one search returns, as the `RecipeCatalogue` port allows. */
export const maxResults = 10

const minTermLength = 2
const maxTermLength = 40

/**
 * Function words and recipe-search filler that never name a dish or an ingredient. Ingredient
 * words stay, even common ones: v1 dropped `butter`, `egg`, `salt` and the like, which lost the
 * main term of queries such as "butter chicken".
 */
const stopwords: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "best",
  "by",
  "for",
  "from",
  "how",
  "in",
  "into",
  "is",
  "make",
  "of",
  "on",
  "or",
  "recipe",
  "recipes",
  "the",
  "to",
  "with"
])

/**
 * The distinct search words of English text, in order: letters and digits only, lowercased, with
 * diacritics removed. Anything else, FTS5 syntax included (quotes, `*`, `-`, `:`, `^`, `+`,
 * parentheses), separates words, so no operator survives.
 */
export const catalogueTerms = (input: string): readonly string[] => {
  const folded = input.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
  const terms: string[] = []
  for (const [word] of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (word.length < minTermLength || word.length > maxTermLength) continue
    if (stopwords.has(word) || terms.includes(word)) continue
    terms.push(word)
    if (terms.length === maxTerms) break
  }
  return terms
}

/**
 * Each term as an FTS5 string. Terms hold letters and digits only, so the quotes cannot be
 * closed early, and a word such as `NEAR`, `OR` or `NOT` is matched as text, not as an operator.
 */
const quoted = (terms: readonly string[]): readonly string[] => terms.map((term) => `"${term}"`)

/** An FTS5 expression matching rows that hold every term. */
export const matchAll = (terms: readonly string[]): string => quoted(terms).join(" AND ")

/** An FTS5 expression matching rows that hold any term. */
export const matchAny = (terms: readonly string[]): string => quoted(terms).join(" OR ")

/** A caller's limit as a whole number from 0 to `maxResults`. */
export const boundedLimit = (limit: number): number =>
  Number.isFinite(limit) ? Math.min(maxResults, Math.max(0, Math.trunc(limit))) : 0
