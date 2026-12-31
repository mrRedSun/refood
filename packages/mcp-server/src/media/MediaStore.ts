import { type HouseholdId, ImageTooLarge, type ImageUnsupported, type MediaId } from "@refood/domain"
import { Context, Effect, FileSystem, Layer, Option, Path, Semaphore } from "effect"
import { randomUUID } from "node:crypto"
import { toWebp } from "./Images.ts"

export type MediaVariant = "full" | "thumbnail"

/** Where images are kept and how large one may be, given by the app. */
export class MediaSettings extends Context.Service<
  MediaSettings,
  { readonly root: string; readonly maxImageBytes: number }
>()("@refood/mcp-server/MediaSettings") {}

const fileName = (id: MediaId, variant: MediaVariant) => (variant === "full" ? `${id}.webp` : `${id}.thumb.webp`)

/**
 * The image files, one directory per Household under `REFOOD_MEDIA_DIR`. Paths are built only from a
 * HouseholdId and a MediaId, both UUIDs, so no caller-supplied text reaches the file system. A file
 * appears whole or not at all: it is written beside its place and renamed into it. Disk failures
 * are defects.
 */
export class MediaStore extends Context.Service<
  MediaStore,
  {
    /** Checks and re-encodes an image, stores it with its thumbnail, and returns its stored size. */
    readonly save: (
      householdId: HouseholdId,
      id: MediaId,
      bytes: Uint8Array
    ) => Effect.Effect<number, ImageUnsupported | ImageTooLarge>
    readonly read: (
      householdId: HouseholdId,
      id: MediaId,
      variant: MediaVariant
    ) => Effect.Effect<Option.Option<Uint8Array>>
    readonly remove: (householdId: HouseholdId, id: MediaId) => Effect.Effect<void>
  }
>()("@refood/mcp-server/MediaStore") {
  static readonly layer = Layer.effect(
    MediaStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { maxImageBytes, root } = yield* MediaSettings
      // Decoding is memory-hungry, so only a few images are processed at once.
      const encoding = yield* Semaphore.make(2)
      yield* fs.makeDirectory(root, { recursive: true }).pipe(Effect.orDie)

      const place = (householdId: HouseholdId, id: MediaId, variant: MediaVariant) =>
        path.join(root, householdId, fileName(id, variant))

      const writeAtomic = (target: string, data: Uint8Array) =>
        Effect.acquireUseRelease(
          Effect.sync(() => `${target}.${randomUUID()}.tmp`),
          (temporary) =>
            Effect.scoped(
              Effect.gen(function* () {
                const file = yield* fs.open(temporary, { flag: "wx", mode: 0o640 })
                yield* file.writeAll(data)
                yield* file.sync
              })
            ).pipe(Effect.andThen(fs.rename(temporary, target))),
          (temporary) => Effect.ignore(fs.remove(temporary, { force: true }))
        )

      const remove = (householdId: HouseholdId, id: MediaId) =>
        Effect.forEach(
          ["full", "thumbnail"] as const,
          (variant) => fs.remove(place(householdId, id, variant), { force: true }),
          { concurrency: 1, discard: true }
        ).pipe(Effect.orDie)

      const save = Effect.fn("MediaStore.save")(function* (householdId: HouseholdId, id: MediaId, bytes: Uint8Array) {
        if (bytes.length > maxImageBytes) {
          yield* Effect.fail(new ImageTooLarge())
        }
        const images = yield* encoding.withPermit(toWebp(bytes))
        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(root, householdId), { recursive: true })
          yield* writeAtomic(place(householdId, id, "full"), images.full)
          yield* writeAtomic(place(householdId, id, "thumbnail"), images.thumbnail)
        }).pipe(
          Effect.orDie,
          Effect.onError(() => remove(householdId, id))
        )
        return images.full.length
      })

      const read = Effect.fn("MediaStore.read")(function* (
        householdId: HouseholdId,
        id: MediaId,
        variant: MediaVariant
      ) {
        const file = place(householdId, id, variant)
        if (!(yield* fs.exists(file))) {
          return Option.none<Uint8Array>()
        }
        return Option.some(yield* fs.readFile(file))
      }, Effect.orDie)

      return MediaStore.of({ save, read, remove })
    })
  )
}
