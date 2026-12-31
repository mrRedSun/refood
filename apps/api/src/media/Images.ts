import { ImageTooLarge, ImageUnsupported } from "@refood/domain"
import { Effect } from "effect"
import sharp from "sharp"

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

/**
 * Re-encodes an image as WebP, upright, at the stored size and as a thumbnail. Only pixels are
 * carried over: EXIF, GPS positions, color profiles and other metadata are all dropped.
 */
export const toWebp = Effect.fn("Images.toWebp")(function* (bytes: Uint8Array) {
  if (sniffImage(bytes) === undefined) {
    yield* Effect.fail(new ImageUnsupported())
  }
  // The header alone names the size, so an oversized image is refused without decoding it.
  const { height, width } = yield* decode(() => sharp(bytes, { limitInputPixels: false }).metadata())
  if (width * height > maxImagePixels) {
    yield* Effect.fail(new ImageTooLarge())
  }
  const render = (edge: number) =>
    decode(() =>
      sharp(bytes, { limitInputPixels: maxImagePixels, failOn: "error" })
        .autoOrient()
        .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .timeout({ seconds: 20 })
        .toBuffer()
    )
  return { full: yield* render(imageEdge), thumbnail: yield* render(thumbnailEdge) }
})
