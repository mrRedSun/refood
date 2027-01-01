import {
  AvatarId,
  ChatPhotoId,
  type HouseholdId,
  ImageTooLarge,
  type ImageUnsupported,
  type MediaId,
  MemberId
} from "@refood/domain"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema, Semaphore } from "effect"
import { randomUUID } from "node:crypto"
import { toAvatar, toWebp } from "./Images.ts"

export type MediaVariant = "full" | "thumbnail"

/** Where images are kept and how large one may be, given by the app. */
export class MediaSettings extends Context.Service<
  MediaSettings,
  { readonly root: string; readonly maxImageBytes: number }
>()("@refood/mcp-server/MediaSettings") {}

const fileName = (id: MediaId, variant: MediaVariant) => (variant === "full" ? `${id}.webp` : `${id}.thumb.webp`)

/** The directory of the profile pictures, beside the Households'. No HouseholdId can spell it. */
const avatarDirectory = "members"

/** A profile picture's file, as `avatars` finds it. */
export interface StoredAvatar {
  readonly memberId: MemberId
  readonly avatarId: AvatarId
  readonly modifiedAt: number
}

/** The directory of the chat photos, whose readers are their thread's and not their Household. */
const chatDirectory = "chats"

/** A chat photo's file, as `chatPhotos` finds it. */
export interface StoredChatPhoto {
  readonly id: ChatPhotoId
  readonly modifiedAt: number
}

const parseChatPhotoId = Schema.decodeUnknownOption(ChatPhotoId)

/** `<memberId>/<avatarId>.webp`, the only names under `avatarDirectory` that are pictures. */
const parseAvatarPath = Schema.decodeUnknownOption(Schema.Tuple([MemberId, AvatarId]))

/**
 * The image files under `REFOOD_MEDIA_DIR`: one directory per Household for its dish photos,
 * `members/<memberId>/` for profile pictures, which go with their Member and not with a Household,
 * and `chats/` for the photos of chat messages.
 * Paths are built only from ids, all UUIDs, so no caller-supplied text reaches the file system. A
 * file appears whole or not at all: it is written beside its place and renamed into it. Disk
 * failures are defects.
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
    /** Checks an image and stores it as a square profile picture. */
    readonly saveAvatar: (
      memberId: MemberId,
      id: AvatarId,
      bytes: Uint8Array
    ) => Effect.Effect<void, ImageUnsupported | ImageTooLarge>
    readonly readAvatar: (memberId: MemberId, id: AvatarId) => Effect.Effect<Option.Option<Uint8Array>>
    readonly removeAvatar: (memberId: MemberId, id: AvatarId) => Effect.Effect<void>
    /** Every profile picture on disk. */
    readonly avatars: Effect.Effect<readonly StoredAvatar[]>
    /** Checks and re-encodes a chat photo and stores it with its thumbnail. */
    readonly saveChatPhoto: (
      id: ChatPhotoId,
      bytes: Uint8Array
    ) => Effect.Effect<void, ImageUnsupported | ImageTooLarge>
    readonly readChatPhoto: (id: ChatPhotoId, variant: MediaVariant) => Effect.Effect<Option.Option<Uint8Array>>
    readonly removeChatPhoto: (id: ChatPhotoId) => Effect.Effect<void>
    /** Every chat photo on disk. */
    readonly chatPhotos: Effect.Effect<readonly StoredChatPhoto[]>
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

      const readFile = Effect.fnUntraced(function* (file: string) {
        if (!(yield* fs.exists(file))) {
          return Option.none<Uint8Array>()
        }
        return Option.some(yield* fs.readFile(file))
      }, Effect.orDie)

      const read = Effect.fn("MediaStore.read")((householdId: HouseholdId, id: MediaId, variant: MediaVariant) =>
        readFile(place(householdId, id, variant))
      )

      const avatarPlace = (memberId: MemberId, id: AvatarId) => path.join(root, avatarDirectory, memberId, `${id}.webp`)

      const saveAvatar = Effect.fn("MediaStore.saveAvatar")(function* (
        memberId: MemberId,
        id: AvatarId,
        bytes: Uint8Array
      ) {
        if (bytes.length > maxImageBytes) {
          yield* Effect.fail(new ImageTooLarge())
        }
        const image = yield* encoding.withPermit(toAvatar(bytes))
        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(root, avatarDirectory, memberId), { recursive: true })
          yield* writeAtomic(avatarPlace(memberId, id), image)
        }).pipe(Effect.orDie)
      })

      const readAvatar = Effect.fn("MediaStore.readAvatar")((memberId: MemberId, id: AvatarId) =>
        readFile(avatarPlace(memberId, id))
      )

      const removeAvatar = Effect.fn("MediaStore.removeAvatar")(function* (memberId: MemberId, id: AvatarId) {
        yield* fs.remove(avatarPlace(memberId, id), { force: true })
      }, Effect.orDie)

      const avatars = Effect.gen(function* () {
        const directory = path.join(root, avatarDirectory)
        if (!(yield* fs.exists(directory))) {
          return []
        }
        const names = yield* fs.readDirectory(directory, { recursive: true })
        const found = yield* Effect.forEach(
          names,
          (name) => {
            const [member, file, ...rest] = name.split(path.sep)
            const ids =
              file?.endsWith(".webp") === true && rest.length === 0
                ? parseAvatarPath([member, file.slice(0, -".webp".length)])
                : Option.none()
            if (Option.isNone(ids)) {
              return Effect.succeed(Option.none<StoredAvatar>())
            }
            const [memberId, avatarId] = ids.value
            return fs.stat(path.join(directory, name)).pipe(
              Effect.map((info) =>
                Option.map(info.mtime, (mtime) => ({ memberId, avatarId, modifiedAt: mtime.getTime() }))
              ),
              // Replaced or removed since the directory was listed.
              Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<StoredAvatar>()))
            )
          },
          { concurrency: 8 }
        )
        return found.flatMap(Option.toArray)
      }).pipe(Effect.orDie, Effect.withSpan("MediaStore.avatars"))

      const chatPlace = (id: ChatPhotoId, variant: MediaVariant) =>
        path.join(root, chatDirectory, variant === "full" ? `${id}.webp` : `${id}.thumb.webp`)

      const removeChatPhoto = (id: ChatPhotoId) =>
        Effect.forEach(
          ["full", "thumbnail"] as const,
          (variant) => fs.remove(chatPlace(id, variant), { force: true }),
          { concurrency: 1, discard: true }
        ).pipe(Effect.orDie)

      const saveChatPhoto = Effect.fn("MediaStore.saveChatPhoto")(function* (id: ChatPhotoId, bytes: Uint8Array) {
        if (bytes.length > maxImageBytes) {
          yield* Effect.fail(new ImageTooLarge())
        }
        const images = yield* encoding.withPermit(toWebp(bytes))
        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(root, chatDirectory), { recursive: true })
          yield* writeAtomic(chatPlace(id, "full"), images.full)
          yield* writeAtomic(chatPlace(id, "thumbnail"), images.thumbnail)
        }).pipe(
          Effect.orDie,
          Effect.onError(() => removeChatPhoto(id))
        )
      })

      const readChatPhoto = Effect.fn("MediaStore.readChatPhoto")((id: ChatPhotoId, variant: MediaVariant) =>
        readFile(chatPlace(id, variant))
      )

      const chatPhotos = Effect.gen(function* () {
        const directory = path.join(root, chatDirectory)
        if (!(yield* fs.exists(directory))) {
          return []
        }
        const found = yield* Effect.forEach(
          yield* fs.readDirectory(directory),
          (name) => {
            // A thumbnail goes with its photo, which is listed.
            const id = name.endsWith(".webp") ? parseChatPhotoId(name.slice(0, -".webp".length)) : Option.none()
            if (Option.isNone(id)) {
              return Effect.succeed(Option.none<StoredChatPhoto>())
            }
            return fs.stat(path.join(directory, name)).pipe(
              Effect.map((info) => Option.map(info.mtime, (mtime) => ({ id: id.value, modifiedAt: mtime.getTime() }))),
              Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<StoredChatPhoto>()))
            )
          },
          { concurrency: 8 }
        )
        return found.flatMap(Option.toArray)
      }).pipe(Effect.orDie, Effect.withSpan("MediaStore.chatPhotos"))

      return MediaStore.of({
        save,
        read,
        remove,
        saveAvatar,
        readAvatar,
        removeAvatar,
        avatars,
        saveChatPhoto,
        readChatPhoto,
        removeChatPhoto,
        chatPhotos
      })
    })
  )
}
