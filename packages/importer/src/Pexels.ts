/**
 * Reading what the Pexels API answers, and which of its photos go ahead. Pure.
 * https://www.pexels.com/api/documentation/
 */

import { type Dish, fittingPhotos, type PhotoCandidate, type PhotoCredit, PexelsPhotoId } from "@refood/domain"
import { Schema } from "effect"

/** The only host a Pexels photo and its preview are fetched from. */
export const pexelsMediaHost = "images.pexels.com"

/** An `https` address on `host`. */
const addressAt = (host: string) =>
  Schema.String.check(
    Schema.makeFilter((address: string) => {
      const url = URL.parse(address)
      return url?.protocol === "https:" && url.hostname === host
    })
  )

const ImageAddress = addressAt(pexelsMediaHost)

export const PexelsPhoto = Schema.Struct({
  id: PexelsPhotoId,
  width: Schema.Number,
  height: Schema.Number,
  /** The photo's own page, which its credit links to. */
  url: addressAt("www.pexels.com"),
  photographer: Schema.String,
  alt: Schema.optional(Schema.NullOr(Schema.String)),
  /** `large2x` fits 1880 by 1300, and `medium` is 350 high. The original can be far larger. */
  src: Schema.Struct({ large2x: ImageAddress, medium: ImageAddress })
})
export type PexelsPhoto = typeof PexelsPhoto.Type

export const PexelsAnswer = Schema.Struct({ photos: Schema.Array(Schema.Unknown) })

/** More than are offered, so that the ones naming the dish are likely among them. */
const asked = 30

/**
 * The parameters of one search. `orientation` takes a single shape, and both landscape and square
 * are wanted, so shapes are sorted here instead.
 */
export const pexelsSearchParams = (text: string): Readonly<Record<string, string>> => ({
  query: text,
  per_page: asked.toString(),
  // Pexels reads a query as English unless told otherwise.
  ...(/\p{Script=Cyrillic}/u.test(text) ? { locale: "uk-UA" } : {})
})

/** The found photo, described by Pexels' text for it. Its credit comes from the caller. */
export const pexelsCandidate = (photo: PexelsPhoto, credit: PhotoCredit): PhotoCandidate => ({
  ref: { _tag: "Pexels", photoId: photo.id },
  title: photo.alt ?? "",
  thumbnailUrl: photo.src.medium,
  imageUrl: photo.src.large2x,
  credit
})

/** Wide and square photos before tall ones, otherwise as Pexels ordered them. */
export const wideFirst = (photos: readonly PexelsPhoto[]): readonly PexelsPhoto[] =>
  photos.toSorted((left, right) => Number(left.height > left.width) - Number(right.height > right.width))

/**
 * At most `limit` of the candidates, those whose description names the dish first, by the rule for
 * Commons files. The rest are only for a Member to choose from.
 */
export const rankedPexels = (dish: Dish, candidates: readonly PhotoCandidate[], limit: number) => {
  const fitting = fittingPhotos(dish, candidates).slice(0, limit)
  const others = candidates.filter((candidate) => !fitting.includes(candidate)).slice(0, limit - fitting.length)
  return { fitting, others }
}
