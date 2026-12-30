import { Confidence, type EvidenceSource } from "./Confidence.ts"

/** The text an import actually collected, by where it came from. */
export type CollectedText = Readonly<Partial<Record<EvidenceSource, readonly string[]>>>

/** What the model claims an amount was read from. Its own output, so not trusted yet. */
export interface ClaimedEvidence {
  readonly source: EvidenceSource
  readonly quote: string
}

const normalize = (text: string): string => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, " ").trim()

/**
 * Decides the confidence of an amount the model read from imported text. It is `FromSource` only
 * when the quoted span, after normalizing Unicode, case and whitespace, appears in the text that
 * was collected from that source; otherwise it is `Estimated`, with `basis` as the reason. This is
 * the only place in the codebase that makes a new `FromSource`; decoding a stored value is the
 * other way one exists.
 */
export const checkEvidence = (claim: ClaimedEvidence, collected: CollectedText, basis: string): Confidence => {
  const quote = normalize(claim.quote)
  const texts = collected[claim.source] ?? []
  const found = quote.length > 0 && texts.some((text) => normalize(text).includes(quote))
  return found
    ? Confidence.cases.FromSource.make({ source: claim.source, quote: claim.quote.trim() })
    : Confidence.cases.Estimated.make({ basis: basis.trim() === "" ? "quote not found in the source" : basis })
}
