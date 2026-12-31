import { Schema } from "effect"

/** Collected text that an ingredient amount can be quoted from. */
export const EvidenceSource = Schema.Literals(["caption", "transcript", "comment", "text"])
export type EvidenceSource = typeof EvidenceSource.Type

/**
 * How far an ingredient amount that a model read from imported material can be trusted.
 *
 * - `FromSource`: the quoted span was found in the collected text. Only the evidence parser
 *   constructs it, after checking the quote.
 * - `FromFrame`: read from a video frame or a photo, which cannot be checked against text.
 * - `Estimated`: a guess, with the basis it was made on.
 *
 * An amount stated in a page's JSON-LD or typed by a Member carries no confidence value at all.
 */
/**
 * A quote the evidence check found in the collected text. The public entry point doesn't export
 * it, so outside `packages/domain` the only ways to hold a `FromSource` are `checkEvidence` and
 * decoding one that was stored.
 */
export const VerifiedQuote = Schema.NonEmptyString.pipe(Schema.brand("VerifiedQuote"))

export const Confidence = Schema.TaggedUnion({
  FromSource: { source: EvidenceSource, quote: VerifiedQuote },
  FromFrame: {
    media: Schema.Literals(["frame", "photo"]),
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  },
  Estimated: { basis: Schema.NonEmptyString }
})
export type Confidence = typeof Confidence.Type
