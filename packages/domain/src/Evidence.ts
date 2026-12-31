import { Confidence, type EvidenceSource, VerifiedQuote } from "./Confidence.ts"
import type { Amount } from "./Quantity.ts"

/** The text an import actually collected, by where it came from. */
export type CollectedText = Readonly<Partial<Record<EvidenceSource, readonly string[]>>>

/** What the model claims an amount was read from. Its own output, so not trusted yet. */
export interface ClaimedEvidence {
  readonly source: EvidenceSource
  readonly quote: string
  /** The amount the model says the quote states. */
  readonly amount: Amount
}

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

/** Whether the quote states the number as a whole number: "12" is not "2", and "1.5" is not "5". */
const statesQuantity = (quote: string, quantity: number): boolean => {
  const digits = String(quantity).replace(".", "\\.")
  return new RegExp(`(?<![\\p{N}.])${digits}(?!\\p{N}|\\.\\p{N})`, "u").test(quote)
}

/**
 * Decides the confidence of an amount the model read from imported text. It is `FromSource` only
 * when the quoted span appears, as whole words, in the text collected from that same source, and
 * the quote states the claimed number as a whole number. Otherwise the amount is `Estimated`, with
 * `basis` as the reason. Units are not compared, since a caption may write "г", "гр" or "грам".
 */
export const checkEvidence = (claim: ClaimedEvidence, collected: CollectedText, basis: string): Confidence => {
  const quote = normalizeEvidence(claim.quote)
  const texts = collected[claim.source] ?? []
  const found =
    quote.length > 0 &&
    statesQuantity(quote, claim.amount.quantity) &&
    texts.some((text) => containsAsWords(normalizeEvidence(text), quote))
  return found
    ? Confidence.cases.FromSource.make({ source: claim.source, quote: VerifiedQuote.make(claim.quote.trim()) })
    : Confidence.cases.Estimated.make({ basis: basis.trim() === "" ? "quote not found in the source" : basis })
}
