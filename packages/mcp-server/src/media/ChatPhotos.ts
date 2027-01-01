import { ChatPhotoRepository } from "@refood/db"
import { ChatPhotoFiles, ChatPhotoId, type ChatThreadId, type ChatViewer, TooManyUnsentPhotos } from "@refood/domain"
import { Clock, Duration, Effect, Layer, Option } from "effect"
import { randomUUID } from "node:crypto"
import { MediaStore } from "./MediaStore.ts"

interface ChatPhotos {
  readonly store: MediaStore["Service"]
  readonly records: ChatPhotoRepository["Service"]
}

/** The most photos a Member can have uploaded and not sent: room for retries, not for a full disk. */
export const maxUnsentPhotos = 40

/**
 * Checks, re-encodes and stores an uploaded photo for a message still to be sent. Once the file
 * exists an interruption waits, so no record is left without its file.
 */
export const keepChatPhoto = ({ store, records }: ChatPhotos, viewer: ChatViewer, bytes: Uint8Array) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const id = ChatPhotoId.make(randomUUID())
      yield* restore(store.saveChatPhoto(id, bytes))
      const added = yield* records
        .add(viewer, id, maxUnsentPhotos)
        .pipe(Effect.onError(() => store.removeChatPhoto(id)))
      if (!added) {
        yield* store.removeChatPhoto(id)
        yield* new TooManyUnsentPhotos()
      }
      return id
    })
  )

/** Deletes a thread's photos, files included. Call it once the thread is deleted. */
export const deleteChatPhotos = ({ store, records }: ChatPhotos, threadId: ChatThreadId) =>
  Effect.gen(function* () {
    const ids = yield* records.removeOfThread(threadId)
    yield* Effect.forEach(ids, store.removeChatPhoto, { concurrency: 4, discard: true })
  }).pipe(Effect.uninterruptible)

/** A file this young may belong to an upload whose record is not written yet. */
const unrecordedGrace = Duration.hours(1)

/**
 * Removes the photos never sent within a day and those of deleted threads, then every file no record
 * names: of a purged thread, a departed Member or a deleted Household, whose records went with them.
 */
export const sweepChatPhotos = ({ store, records }: ChatPhotos) =>
  Effect.gen(function* () {
    const expired = yield* records.expire
    yield* Effect.forEach(expired, store.removeChatPhoto, { concurrency: 4, discard: true })
    // The files are listed first: a photo recorded after that is not in the list.
    const stored = yield* store.chatPhotos
    const recorded = yield* records.all
    const before = (yield* Clock.currentTimeMillis) - Duration.toMillis(unrecordedGrace)
    const orphans = stored.filter((file) => !recorded.has(file.id) && file.modifiedAt < before)
    yield* Effect.forEach(orphans, (file) => store.removeChatPhoto(file.id), { concurrency: 4, discard: true })
    return { chatPhotosSwept: expired.length + orphans.length }
  }).pipe(Effect.withSpan("ChatPhotos.sweep"))

/** `ChatPhotoFiles` over the media store, for whoever the photo's record shows it to. */
export const ChatPhotoFilesLive = Layer.effect(
  ChatPhotoFiles,
  Effect.gen(function* () {
    const store = yield* MediaStore
    const records = yield* ChatPhotoRepository
    return ChatPhotoFiles.of({
      read: (viewer, id) =>
        Effect.flatMap(records.visibleTo(viewer, id), (visible) =>
          visible ? store.readChatPhoto(id, "full") : Effect.succeed(Option.none())
        )
    })
  })
)
