import { Schema } from "effect"
import { Confidence, EvidenceSource, VerifiedQuote } from "./Confidence.ts"
import { Amount, type Unit } from "./Quantity.ts"

/** The text an import actually collected, by where it came from. */
export type CollectedText = Readonly<Partial<Record<EvidenceSource, readonly string[]>>>

/**
 * What the model claims an amount was read from. Its own output, so not trusted yet. The importer
 * decodes model output with this schema, which holds no `Confidence`: a model can't hand back a
 * `FromSource`, since only `checkEvidence` makes one.
 */
export const ClaimedEvidence = Schema.Struct({
  source: EvidenceSource,
  quote: Schema.String.check(Schema.isMaxLength(500)),
  /** The ingredient the amount is for, as the recipe names it. */
  ingredient: Schema.String.check(Schema.isMaxLength(200)),
  /** The amount the model says the quote states. */
  amount: Amount
})
export type ClaimedEvidence = typeof ClaimedEvidence.Type

/**
 * Text as compared: Unicode compatibility form, lower case without the host's locale, one space
 * between words, and a decimal comma between digits read as a point ("1,5" is "1.5").
 */
export const normalizeEvidence = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/(\p{N}),(\p{N})/gu, "$1.$2")
    .trim()

const isWordCharacter = (character: string | undefined): boolean =>
  character !== undefined && /[\p{L}\p{N}]/u.test(character)

/**
 * Whether `needle` occurs in `haystack` as whole words: no letter or digit right before or after
 * it, and not the end or start of a decimal ("5 кг" is not found in "1.5 кг").
 */
const containsAsWords = (haystack: string, needle: string): boolean => {
  for (let from = haystack.indexOf(needle); from !== -1; from = haystack.indexOf(needle, from + 1)) {
    const end = from + needle.length
    const startsInsideDecimal = haystack[from - 1] === "." && isWordCharacter(haystack[from - 2])
    const endsInsideDecimal = haystack[end] === "." && isWordCharacter(haystack[end + 1])
    if (
      !isWordCharacter(haystack[from - 1]) &&
      !isWordCharacter(haystack[end]) &&
      !startsInsideDecimal &&
      !endsInsideDecimal
    ) {
      return true
    }
  }
  return false
}

/** How each unit may be written right after the number, after `normalizeEvidence`. */
const spellings: Record<Unit, readonly string[]> = {
  g: ["г", "гр", "грам", "грамів", "грами", "g", "gr", "gram", "grams"],
  kg: ["кг", "кілограм", "кілограми", "кілограмів", "kg", "kilo", "kilos", "kilogram", "kilograms"],
  ml: ["мл", "мілілітр", "мілілітрів", "ml", "millilitre", "millilitres", "milliliter", "milliliters"],
  l: ["л", "літр", "літри", "літрів", "l", "litre", "litres", "liter", "liters"],
  tsp: ["ч. л.", "ч.л.", "ч л", "чайна ложка", "чайні ложки", "чайних ложок", "tsp", "teaspoon", "teaspoons"],
  tbsp: [
    "ст. л.",
    "ст.л.",
    "ст л",
    "столова ложка",
    "столові ложки",
    "столових ложок",
    "tbsp",
    "tablespoon",
    "tablespoons"
  ],
  cup: ["чашка", "чашки", "чашок", "cup", "cups"],
  glass: ["склянка", "склянки", "склянок", "glass", "glasses"],
  piece: ["шт", "шт.", "штука", "штуки", "штук", "pcs", "piece", "pieces"]
}

const allSpellings = Object.entries(spellings).flatMap(([unit, written]) =>
  written.map((spelling) => ({ unit, spelling }))
)

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")

/** Every number in the quote, as written: "1.5" counts once, not as "1" and "5". */
const numbersIn = (quote: string): readonly { readonly value: string; readonly end: number }[] =>
  Array.from(quote.matchAll(/\p{N}+(?:\.\p{N}+)?/gu), (match) => ({
    value: match[0],
    end: match.index + match[0].length
  }))

/** The unit written right after a number, if any is one of `spellings`; the longest match wins. */
const unitAfter = (quote: string, end: number): string | undefined => {
  const rest = quote.slice(end).trimStart()
  const found = allSpellings
    .filter(({ spelling }) => rest.startsWith(spelling) && !isWordCharacter(rest[spelling.length]))
    .sort((a, b) => b.spelling.length - a.spelling.length)[0]
  return found?.unit
}

/**
 * A stem of each word of the ingredient's name, so "цукор" is found in "цукру" and "борошно" in
 * "борошна". A word whose stem changes more than that ("сіль", "солі") is not found, and the
 * amount stays an estimate, which is the safe side.
 */
const mentions = (quote: string, ingredient: string): boolean => {
  const words = normalizeEvidence(ingredient)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3)
  return (
    words.length > 0 &&
    words.every((word) => {
      const stem = word.slice(0, Math.max(3, word.length - 2))
      return new RegExp(`(?<![\\p{L}\\p{N}])${escape(stem)}`, "u").test(quote)
    })
  )
}

/**
 * Whether the quote states exactly this amount and nothing else: it holds one number, that number
 * is the claimed quantity, and the unit written after it is the claimed unit. A piece may have no
 * unit written ("2 буряки"), but not another one.
 */
const statesAmount = (quote: string, amount: Amount): boolean => {
  const numbers = numbersIn(quote)
  const [only] = numbers
  if (numbers.length !== 1 || only === undefined || Number(only.value) !== amount.quantity) {
    return false
  }
  const unit = unitAfter(quote, only.end)
  return unit === amount.unit || (unit === undefined && amount.unit === "piece")
}

/**
 * Decides the confidence of an amount the model read from imported text. It is `FromSource` only
 * when the quoted span appears, as whole words, in the text collected from that same source, the
 * quote holds exactly one amount, that amount is the claimed number with the claimed unit written
 * after it, and the quote names the ingredient. A quote of a whole sentence with several amounts
 * can't vouch for one of them. Otherwise the amount is `Estimated`, with `basis` as the reason.
 */
export const checkEvidence = (claim: ClaimedEvidence, collected: CollectedText, basis: string): Confidence => {
  const quote = normalizeEvidence(claim.quote)
  const texts = collected[claim.source] ?? []
  const found =
    quote.length > 0 &&
    statesAmount(quote, claim.amount) &&
    mentions(quote, claim.ingredient) &&
    texts.some((text) => containsAsWords(normalizeEvidence(text), quote))
  return found
    ? Confidence.cases.FromSource.make({ source: claim.source, quote: VerifiedQuote.make(claim.quote.trim()) })
    : Confidence.cases.Estimated.make({ basis: basis.trim() === "" ? "quote not found in the source" : basis })
}
