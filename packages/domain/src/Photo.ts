import { Equal, Match, type Option, Schema } from "effect"
import { ServiceCause } from "./Outage.ts"
import { MediaId } from "./Ids.ts"

/** A service the dish photo finder asks. */
export const PhotoSourceName = Schema.Literals(["wikipedia", "wikimediaCommons", "theMealDb", "openverse", "pixabay"])
export type PhotoSourceName = typeof PhotoSourceName.Type

/**
 * Where a stored image came from: a Member's file, a link a Member pasted, or the service that
 * vouches for its license. Wikipedia and TheMealDB only lead to Commons files, so a photo found
 * through them is a Commons photo.
 */
export const ImageSource = Schema.Literals(["upload", "link", "wikimediaCommons", "openverse", "pixabay"])
export type ImageSource = typeof ImageSource.Type

const credit = {
  openLicense: Schema.Literals(["CC0", "PD"]),
  /** `Pixabay` is the Pixabay content license, which is not a Creative Commons one. */
  attributionLicense: Schema.Literals(["CC-BY", "CC-BY-SA", "Pixabay"])
}

/** Licenses that need no attribution. */
const UnattributedLicense = Schema.Literals(["CC0", "PD", "uploaded"])

/**
 * Licenses a dish photo may have, made from the two that `RecipeImage` uses so they can't drift
 * apart. Non-commercial and no-derivatives licenses are refused. The Pixabay license asks for no
 * credit, but its API asks to say where a photo is from, so a Pixabay photo is credited like a CC BY
 * one.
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

export const PixabayPhotoId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("PixabayPhotoId"))
export type PixabayPhotoId = typeof PixabayPhotoId.Type

/**
 * Names a found photo to its source. A client picks a photo by this alone, so the license and
 * author are always read from the source again and never taken from the client.
 */
export const PhotoRef = Schema.TaggedUnion({
  Commons: { file: CommonsFile },
  Openverse: { imageId: OpenverseImageId },
  Pixabay: { photoId: PixabayPhotoId }
})
export type PhotoRef = typeof PhotoRef.Type

/** The source that vouches for a found photo's license, stored with the photo. */
export const imageSourceOf = (ref: PhotoRef) =>
  Match.valueTags(ref, {
    Commons: () => "wikimediaCommons" as const,
    Openverse: () => "openverse" as const,
    Pixabay: () => "pixabay" as const
  })

/** A photo the finder offers for a Recipe. */
export const PhotoCandidate = Schema.Struct({
  ref: PhotoRef,
  title: Schema.String,
  thumbnailUrl: Schema.NonEmptyString,
  imageUrl: Schema.NonEmptyString,
  credit: PhotoCredit,
  /** It leads an article about the dish searched for, so it fits whatever its file is called. */
  articleLead: Schema.optionalKey(Schema.Boolean)
})
export type PhotoCandidate = typeof PhotoCandidate.Type

/** What the finder found, and which sources did not answer. */
export const PhotoSearchResult = Schema.Struct({
  candidates: Schema.Array(PhotoCandidate),
  unavailable: Schema.Array(PhotoSourceName),
  /** Why, as one cause to tell a Member, when a source did not answer. */
  outage: Schema.optionalKey(ServiceCause),
  /** The sources that were not asked because they search in English only, and the search was not. */
  englishOnly: Schema.Array(PhotoSourceName)
})
export type PhotoSearchResult = typeof PhotoSearchResult.Type

const stored = { mediaId: MediaId, source: ImageSource }

/**
 * A dish photo, with the attribution shown beside it. CC-BY, CC-BY-SA and Pixabay require the
 * author and the source to be named, so a photo under those licenses cannot be stored without them; an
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

/** The change of a Recipe's photo from one RecipeRevision to another, if there is one. */
export const diffImage = (before: Option.Option<RecipeImage>, after: Option.Option<RecipeImage>) =>
  Equal.equals(before, after) ? [] : [{ _tag: "ImageChanged" as const, before, after }]
