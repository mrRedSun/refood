import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { boundedLimit, catalogueTerms, matchAll, matchAny, maxResults, maxTerms } from "../src/CatalogueQuery.ts"

/** Only quoted words, joined by one operator: nothing a caller wrote can act as FTS5 syntax. */
const onlyQuotedWords = (expression: string, operator: "AND" | "OR"): boolean =>
  expression.split(` ${operator} `).every((part) => /^"[\p{L}\p{N}]+"$/u.test(part))

describe("catalogueTerms", () => {
  it("keeps plurals whole, for the index's Porter stemmer to fold", () => {
    // v1 cut a trailing "s" itself and compared "tomatoe" with "tomato", which never matched.
    assert.deepStrictEqual(catalogueTerms("tomatoes"), ["tomatoes"])
    assert.deepStrictEqual(catalogueTerms("tomato"), ["tomato"])
    assert.deepStrictEqual(catalogueTerms("eggs"), ["eggs"])
  })

  it("keeps ingredient words that v1 dropped as stopwords", () => {
    assert.deepStrictEqual(catalogueTerms("butter chicken"), ["butter", "chicken"])
    assert.deepStrictEqual(catalogueTerms("egg"), ["egg"])
    assert.deepStrictEqual(catalogueTerms("salt, pepper, oil, sugar, flour and water"), [
      "salt",
      "pepper",
      "oil",
      "sugar",
      "flour",
      "water"
    ])
  })

  it("drops function words and search filler", () => {
    assert.deepStrictEqual(catalogueTerms("How to make the best tomato soup recipe"), ["tomato", "soup"])
    assert.deepStrictEqual(catalogueTerms("the and of with"), [])
  })

  it("lowercases, removes diacritics, and keeps each word once", () => {
    assert.deepStrictEqual(catalogueTerms("Jalapeño CRÈME fraîche, crème"), ["jalapeno", "creme", "fraiche"])
  })

  it("splits FTS5 syntax into plain words", () => {
    const cases: readonly (readonly [string, readonly string[]])[] = [
      [`"egg" "rice`, ["egg", "rice"]],
      ["egg*", ["egg"]],
      ["-butter", ["butter"]],
      ["title:soup", ["title", "soup"]],
      ["NEAR(egg rice, 2)", ["near", "egg", "rice"]],
      ["egg OR rice", ["egg", "rice"]],
      ["egg AND NOT rice", ["egg", "not", "rice"]],
      ["(egg) ^soup +rice", ["egg", "soup", "rice"]],
      [`{title ingredients}: "x"`, ["title", "ingredients"]]
    ]
    for (const [input, expected] of cases) assert.deepStrictEqual(catalogueTerms(input), expected, input)
  })

  it("drops single characters and overlong words", () => {
    assert.deepStrictEqual(catalogueTerms(`a b ${"x".repeat(41)} ox`), ["ox"])
  })

  it("keeps at most the first maxTerms words", () => {
    const words = Array.from({ length: 30 }, (_, index) => `word${index.toString()}`)
    assert.deepStrictEqual(catalogueTerms(words.join(" ")), words.slice(0, maxTerms))
  })
})

describe("FTS5 expressions", () => {
  it("quotes every term", () => {
    assert.strictEqual(matchAll(["butter", "chicken"]), `"butter" AND "chicken"`)
    assert.strictEqual(matchAny(["butter", "chicken"]), `"butter" OR "chicken"`)
    assert.strictEqual(matchAll(["near"]), `"near"`)
  })

  it.prop("hold only quoted words, whatever the input", [Schema.String], ([input]) => {
    const terms = catalogueTerms(input)
    return terms.length === 0 || (onlyQuotedWords(matchAll(terms), "AND") && onlyQuotedWords(matchAny(terms), "OR"))
  })

  it("hold only quoted words for hostile input", () => {
    for (const input of [`") OR title:x NEAR(a b) * -c ^d`, `""""`, `egg" OR "1"="1`, "*:*", "\u0000egg\u202erice"]) {
      const terms = catalogueTerms(input)
      assert.isTrue(terms.length === 0 || onlyQuotedWords(matchAny(terms), "OR"), input)
    }
  })
})

describe("boundedLimit", () => {
  it("keeps a limit between 0 and maxResults", () => {
    assert.strictEqual(boundedLimit(3), 3)
    assert.strictEqual(boundedLimit(0), 0)
    assert.strictEqual(boundedLimit(-2), 0)
    assert.strictEqual(boundedLimit(2.9), 2)
    assert.strictEqual(boundedLimit(500), maxResults)
    assert.strictEqual(boundedLimit(Number.NaN), 0)
    assert.strictEqual(boundedLimit(Number.POSITIVE_INFINITY), 0)
  })
})
