import { ImageTooLarge, ImageUnsupported } from "@refood/domain"
import { Data, Effect } from "effect"
import sharp from "sharp"
import { insideBands } from "./Bands.ts"

/** The most pixels decoded, so a small file cannot unpack into gigabytes of memory. */
export const maxImagePixels = 40_000_000

/** The longest edge of the stored image and of its thumbnail. */
export const imageEdge = 2048
export const thumbnailEdge = 480

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  signature.every((byte, index) => bytes[offset + index] === byte)

/**
 * The image format the leading bytes declare, for the formats accepted. Everything else, SVG
 * included, is refused before a decoder sees it. A declared content type is not trusted.
 */
export const sniffImage = (bytes: Uint8Array): "jpeg" | "png" | "webp" | undefined => {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "jpeg"
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "png"
  }
  const riff = startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
  return riff && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8) ? "webp" : undefined
}

const decode = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ try: operation, catch: () => new ImageUnsupported() })

/** Refuses what is not a JPEG, PNG or WebP image, or has more pixels than the limit. */
const checkImage = Effect.fn("Images.checkImage")(function* (bytes: Uint8Array) {
  if (sniffImage(bytes) === undefined) {
    yield* Effect.fail(new ImageUnsupported())
  }
  // The header alone names the size, so an oversized image is refused without decoding it.
  const { height, width } = yield* decode(() => sharp(bytes, { limitInputPixels: false }).metadata())
  if (width * height > maxImagePixels) {
    yield* Effect.fail(new ImageTooLarge())
  }
})

/**
 * Re-encodes a checked image as WebP, upright, within `edge`. Only pixels are carried over: EXIF,
 * GPS positions, color profiles and other metadata are all dropped.
 */
const render = (bytes: Uint8Array, edge: number) =>
  decode(() =>
    sharp(bytes, { limitInputPixels: maxImagePixels, failOn: "error" })
      .autoOrient()
      .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .timeout({ seconds: 20 })
      .toBuffer()
  )

/** An image as it is stored: at the stored size and as a thumbnail. */
export const toWebp = Effect.fn("Images.toWebp")(function* (bytes: Uint8Array) {
  yield* checkImage(bytes)
  return { full: yield* render(bytes, imageEdge), thumbnail: yield* render(bytes, thumbnailEdge) }
})

/** The edge of a stored profile picture. */
export const avatarEdge = 512

/**
 * A profile picture as it is stored: upright, cut to a square around the middle, at most
 * `avatarEdge` wide, on white where it was transparent. Only pixels are carried over.
 */
export const toAvatar = Effect.fn("Images.toAvatar")(function* (bytes: Uint8Array) {
  yield* checkImage(bytes)
  const { autoOrient: size } = yield* decode(() => sharp(bytes, { limitInputPixels: false }).metadata())
  const edge = Math.min(size.width, size.height, avatarEdge)
  return yield* decode(() =>
    sharp(bytes, { limitInputPixels: maxImagePixels, failOn: "error" })
      .autoOrient()
      .resize({ width: edge, height: edge, fit: "cover" })
      .flatten({ background: "white" })
      .webp({ quality: 82 })
      .timeout({ seconds: 20 })
      .toBuffer()
  )
})

/** A found photo's preview: a thumbnail that is served and not stored. */
export const toPreview = Effect.fn("Images.toPreview")(function* (bytes: Uint8Array) {
  yield* checkImage(bytes)
  return yield* render(bytes, thumbnailEdge)
})

/** A photo whose bands are too much of it to be cut away. */
export class PhotoBordered extends Data.TaggedError("PhotoBordered") {}

/** The most of a photo's area that is cut away with its bands. */
const mostCut = 0.25

/** The edge of the copy the bands are read on. */
const readEdge = 400

/**
 * A found photo without the plain white or black bands along its edges, ready to be stored; the bytes
 * as they are when it has none. A Member's own picture is never cut.
 */
export const trimBands = Effect.fn("Images.trimBands")(function* (bytes: Uint8Array) {
  yield* checkImage(bytes)
  const upright = () => sharp(bytes, { limitInputPixels: maxImagePixels, failOn: "error" }).autoOrient()
  const { data, info } = yield* decode(() =>
    upright()
      .flatten({ background: "white" })
      .toColourspace("srgb")
      .resize({ width: readEdge, height: readEdge, fit: "inside", withoutEnlargement: true })
      .raw()
      .timeout({ seconds: 20 })
      .toBuffer({ resolveWithObject: true })
  )
  const { bottom, left, right, top } = insideBands({ data, width: info.width, height: info.height })
  const kept = ((right - left) / info.width) * ((bottom - top) / info.height)
  if (kept === 1) {
    return bytes
  }
  if (kept < 1 - mostCut) {
    yield* Effect.fail(new PhotoBordered())
  }
  const { autoOrient: size } = yield* decode(() => sharp(bytes, { limitInputPixels: false }).metadata())
  const x = Math.ceil((left * size.width) / info.width)
  const y = Math.ceil((top * size.height) / info.height)
  return yield* decode(() =>
    upright()
      .extract({
        left: x,
        top: y,
        width: Math.floor((right * size.width) / info.width) - x,
        height: Math.floor((bottom * size.height) / info.height) - y
      })
      .resize({ width: imageEdge, height: imageEdge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 92 })
      .timeout({ seconds: 20 })
      .toBuffer()
  )
})
