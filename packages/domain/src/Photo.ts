import { Equal, type Option, Schema } from "effect"
import { MediaId } from "./Ids.ts"

/** A service the dish photo finder asks. */
export const PhotoSourceName = Schema.Literals(["wikipedia", "wikimediaCommons", "theMealDb", "openverse"])
export type PhotoSourceName = typeof PhotoSourceName.Type

/**
 * Where a stored image came from: a Member's file, a link a Member pasted, or the service that
 * vouches for its license. Wikipedia and TheMealDB only lead to Commons files, so a photo found
 * through them is a Commons photo.
 */
export const ImageSource = Schema.Literals(["upload", "link", "wikimediaCommons", "openverse"])
export type ImageSource = typeof ImageSource.Type

const credit = {
  openLicense: Schema.Literals(["CC0", "PD"]),
  attributionLicense: Schema.Literals(["CC-BY", "CC-BY-SA"])
}

/** Licenses that need no attribution. */
const UnattributedLicense = Schema.Literals(["CC0", "PD", "uploaded"])

/**
 * Licenses a dish photo may have, made from the two that `RecipeImage` uses so they can't drift
 * apart. Non-commercial and no-derivatives licenses are refused.
 */
export const ImageLicense = Schema.Literals([...UnattributedLicense.literals, ...credit.attributionLicense.literals])
export type ImageLicense = typeof ImageLicense.Type

/** The license of a found photo, with the page and author it must be credited to. */
export const PhotoCredit = Schema.Union([
  Schema.Struct({
    license: credit.openLicense,
    sourceUrl: Schema.NonEmptyString,
    author: Schema.OptionFromNullOr(Schema.NonEmptyString)
  }),
  Schema.Struct({
    license: credit.attributionLicense,
    sourceUrl: Schema.NonEmptyString,
    author: Schema.NonEmptyString
  })
])
export type PhotoCredit = typeof PhotoCredit.Type

/** A file name on Wikimedia Commons, without `File:`. It can never name more than one file. */
export const CommonsFile = Schema.String.check(
  Schema.isMaxLength(240),
  Schema.isPattern(/^[^|#<>[\]{}\p{Cc}]+$/u)
).pipe(Schema.brand("CommonsFile"))
export type CommonsFile = typeof CommonsFile.Type

export const OpenverseImageId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("OpenverseImageId"))
export type OpenverseImageId = typeof OpenverseImageId.Type

/**
 * Names a found photo to its source. A client picks a photo by this alone, so the license and
 * author are always read from the source again and never taken from the client.
 */
export const PhotoRef = Schema.TaggedUnion({
  Commons: { file: CommonsFile },
  Openverse: { imageId: OpenverseImageId }
})
export type PhotoRef = typeof PhotoRef.Type

/** A photo the finder offers for a Recipe. */
export const PhotoCandidate = Schema.Struct({
  ref: PhotoRef,
  title: Schema.String,
  thumbnailUrl: Schema.NonEmptyString,
  imageUrl: Schema.NonEmptyString,
  credit: PhotoCredit
})
export type PhotoCandidate = typeof PhotoCandidate.Type

/** What the finder found, and which sources did not answer. */
export const PhotoSearchResult = Schema.Struct({
  candidates: Schema.Array(PhotoCandidate),
  unavailable: Schema.Array(PhotoSourceName)
})
export type PhotoSearchResult = typeof PhotoSearchResult.Type

const stored = { mediaId: MediaId, source: ImageSource }

/**
 * A dish photo, with the attribution shown beside it. CC-BY and CC-BY-SA require the author and
 * the source to be named, so a photo under those licenses cannot be stored without them; an
 * uploaded, CC0 or public-domain photo may leave them out.
 */
export const RecipeImage = Schema.Union([
  Schema.Struct({
    ...stored,
    license: UnattributedLicense,
    sourceUrl: Schema.OptionFromNullOr(Schema.NonEmptyString),
    author: Schema.OptionFromNullOr(Schema.NonEmptyString)
  }),
  Schema.Struct({
    ...stored,
    license: credit.attributionLicense,
    sourceUrl: Schema.NonEmptyString,
    author: Schema.NonEmptyString
  })
])
export type RecipeImage = typeof RecipeImage.Type

/** A word's first letters, enough to match its other forms in either language. */
const stems = (text: string): readonly string[] =>
  (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/\p{L}{3,}/gu) ?? []
  ).map((word) => word.slice(0, 4))

const fillers = new Set(["with", "and", "the", "for", "from", "file", "jpg", "jpeg", "png", "webp"])

/**
 * The candidates whose title names something of the dish, those naming most of it first. A source
 * that answers with something unrelated gives no photo rather than a wrong one.
 */
export const fittingPhotos = (dish: string, candidates: readonly PhotoCandidate[]): readonly PhotoCandidate[] => {
  const wanted = new Set(stems(dish).filter((stem) => !fillers.has(stem)))
  return candidates
    .map((candidate) => ({
      candidate,
      shared: new Set(stems(candidate.title).filter((stem) => wanted.has(stem))).size
    }))
    .filter(({ shared }) => shared > 0)
    .toSorted((left, right) => right.shared - left.shared)
    .map(({ candidate }) => candidate)
}

/** The change of a Recipe's photo from one RecipeRevision to another, if there is one. */
export const diffImage = (before: Option.Option<RecipeImage>, after: Option.Option<RecipeImage>) =>
  Equal.equals(before, after) ? [] : [{ _tag: "ImageChanged" as const, before, after }]
