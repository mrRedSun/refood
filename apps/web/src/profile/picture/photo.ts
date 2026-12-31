import { Data, Effect } from "effect"
import { sourceSquare, type Crop, type Size } from "./crop.ts"

/** Larger files are not opened: decoding them can run a phone out of memory. */
const maxFileBytes = 40 * 1024 * 1024
const maxPixels = 100_000_000
/** The edge of what is uploaded; the api stores less. */
const uploadEdge = 768
const readTimeout = "20 seconds"

/** A photo the browser has decoded, upright by its EXIF orientation. */
export interface Photo {
  readonly source: CanvasImageSource
  readonly size: Size
}

export class PhotoUnopened extends Data.TaggedError("PhotoUnopened")<{
  readonly problem: "unreadable" | "heic" | "tooLarge"
}> {}

/** Whether a file says it is HEIC or HEIF, which only some browsers can decode. */
export const isHeic = (file: { readonly name: string; readonly type: string }): boolean =>
  /^image\/hei[cf]/u.test(file.type) || /\.hei[cf]$/iu.test(file.name)

const unopened = (file: File) => new PhotoUnopened({ problem: isHeic(file) ? "heic" : "unreadable" })

/**
 * Decodes the chosen file with the browser, which also converts HEIC where it can, as Safari does.
 * Nothing leaves the device here.
 */
export const openPhoto = (file: File): Effect.Effect<Photo, PhotoUnopened> =>
  Effect.gen(function* () {
    if (file.size > maxFileBytes) {
      yield* new PhotoUnopened({ problem: "tooLarge" })
    }
    const image = yield* Effect.acquireUseRelease(
      Effect.sync(() => URL.createObjectURL(file)),
      (url) =>
        Effect.tryPromise({
          try: async () => {
            const element = new Image()
            element.src = url
            await element.decode()
            return element
          },
          catch: () => unopened(file)
        }),
      (url) =>
        Effect.sync(() => {
          URL.revokeObjectURL(url)
        })
    )
    const size = { width: image.naturalWidth, height: image.naturalHeight }
    if (size.width === 0 || size.height === 0) {
      yield* unopened(file)
    }
    if (size.width * size.height > maxPixels) {
      yield* new PhotoUnopened({ problem: "tooLarge" })
    }
    return { source: image, size }
  }).pipe(
    Effect.timeout(readTimeout),
    Effect.catchTag("TimeoutError", () => Effect.fail(unopened(file)))
  )

/** Draws the kept square over the whole canvas, on white where the photo is transparent. */
export const drawCrop = (canvas: HTMLCanvasElement, photo: Photo, crop: Crop): void => {
  const context = canvas.getContext("2d")
  if (context === null) return
  const { edge, x, y } = sourceSquare(photo.size, crop)
  context.imageSmoothingQuality = "high"
  context.fillStyle = "white"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(photo.source, x, y, edge, edge, 0, 0, canvas.width, canvas.height)
}

/** The kept square as a JPEG, which carries none of the file's metadata. */
export const cropPhoto = (photo: Photo, crop: Crop): Effect.Effect<Uint8Array, PhotoUnopened> =>
  Effect.tryPromise({
    try: async () => {
      const canvas = document.createElement("canvas")
      canvas.width = Math.min(uploadEdge, Math.round(sourceSquare(photo.size, crop).edge))
      canvas.height = canvas.width
      drawCrop(canvas, photo, crop)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (made) => {
            if (made === null) reject(new Error("The canvas made no image"))
            else resolve(made)
          },
          "image/jpeg",
          0.9
        )
      })
      return new Uint8Array(await blob.arrayBuffer())
    },
    catch: () => new PhotoUnopened({ problem: "unreadable" })
  }).pipe(
    Effect.timeout(readTimeout),
    Effect.catchTag("TimeoutError", () => Effect.fail(new PhotoUnopened({ problem: "unreadable" })))
  )
