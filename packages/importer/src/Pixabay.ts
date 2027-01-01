/**
 * Reading what the Pixabay API answers, and which of its photos go ahead. Pure.
 * https://pixabay.com/api/docs/
 */

import {
  clipText,
  type Dish,
  fittingPhotos,
  type PhotoCandidate,
  type PhotoCredit,
  PixabayPhotoId
} from "@refood/domain"
import { Option, Schema } from "effect"

/**
 * The only hosts a Pixabay photo and its preview are fetched from, redirects included: the API
 * gives its files on the first, and its preview files are on the second.
 */
export const pixabayMediaHosts: ReadonlySet<string> = new Set(["pixabay.com", "cdn.pixabay.com"])

/** An `https` address on one of `hosts`. */
const addressOn = (hosts: ReadonlySet<string>) =>
  Schema.String.check(
    Schema.makeFilter((address: string) => {
      const url = URL.parse(address)
      return url?.protocol === "https:" && hosts.has(url.hostname)
    })
  )

const ImageAddress = addressOn(pixabayMediaHosts)

export const PixabayPhoto = Schema.Struct({
  id: PixabayPhotoId,
  imageWidth: Schema.Number,
  imageHeight: Schema.Number,
  /** The photo's own page, which its credit links to. */
  pageURL: addressOn(new Set(["pixabay.com"])),
  user: Schema.String,
  type: Schema.optional(Schema.String),
  /** `webformatURL` is at most 640 on its longer side and lasts a day; `largeImageURL` at most 1280. */
  webformatURL: ImageAddress,
  largeImageURL: ImageAddress,
  // The API answers these three without documenting them, so each may be missing.
  heading: Schema.optional(Schema.NullOr(Schema.String)),
  isAiGenerated: Schema.optional(Schema.Boolean),
  isLowQuality: Schema.optional(Schema.Boolean)
})
export type PixabayPhoto = typeof PixabayPhoto.Type

export const PixabayAnswer = Schema.Struct({ hits: Schema.Array(Schema.Unknown) })

/** More than are offered, so that the ones naming the dish are likely among them. */
const asked = 30

/** The longest search Pixabay takes. */
const longestQuery = 100

/** What every request asks for: photos only, fit for all ages. */
export const pixabayFilters: Readonly<Record<string, string>> = { image_type: "photo", safesearch: "true" }

/** The parameters of one search, or none for a text in Ukrainian, which finds nothing there. */
export const pixabaySearchParams = (text: string): Option.Option<Readonly<Record<string, string>>> =>
  /\p{Script=Cyrillic}/u.test(text)
    ? Option.none()
    : Option.some({
        ...pixabayFilters,
        q: clipText(text, longestQuery, { ellipsis: "" }),
        category: "food",
        per_page: asked.toString()
      })

/** Whether a photo may be offered at all: a real photograph, and not one Pixabay itself marks down. */
export const isOffered = (photo: PixabayPhoto): boolean =>
  photo.isAiGenerated !== true &&
  photo.isLowQuality !== true &&
  (photo.type === undefined || photo.type === "photo") &&
  !/illustration/iu.test(photo.heading ?? "")

/** The heading without the "Photo" Pixabay ends it with; empty without one, and then it names no dish. */
const titleOf = (photo: PixabayPhoto): string => (photo.heading ?? "").replace(/(?:^|\s+)photo\s*$/iu, "").trim()

/** The found photo, described by its heading. Its credit comes from the caller. */
export const pixabayCandidate = (photo: PixabayPhoto, credit: PhotoCredit): PhotoCandidate => ({
  ref: { _tag: "Pixabay", photoId: photo.id },
  title: titleOf(photo),
  thumbnailUrl: photo.webformatURL,
  imageUrl: photo.largeImageURL,
  credit
})

/** Wide and square photos before tall ones, otherwise as Pixabay ordered them. */
export const wideFirst = (photos: readonly PixabayPhoto[]): readonly PixabayPhoto[] =>
  photos.toSorted(
    (left, right) => Number(left.imageHeight > left.imageWidth) - Number(right.imageHeight > right.imageWidth)
  )

/**
 * At most `limit` of the candidates, those whose heading names the dish first, by the rule for
 * Commons files. The rest are only for a Member to choose from.
 */
export const rankedPixabay = (dish: Dish, candidates: readonly PhotoCandidate[], limit: number) => {
  const fitting = fittingPhotos(dish, candidates).slice(0, limit)
  const others = candidates.filter((candidate) => !fitting.includes(candidate)).slice(0, limit - fitting.length)
  return { fitting, others }
}
