import type { AvatarRepository } from "@refood/db"
import { AvatarId, type MemberId } from "@refood/domain"
import { Clock, Duration, Effect, Option } from "effect"
import { randomUUID } from "node:crypto"
import type { MediaStore } from "./MediaStore.ts"

interface Avatars {
  readonly store: MediaStore["Service"]
  readonly records: AvatarRepository["Service"]
}

/**
 * Stores a new picture for the Member and deletes the one it replaces. A refused image changes
 * nothing. Once the file exists an interruption waits, so no record is left without its file.
 */
export const replaceAvatar = ({ store, records }: Avatars, memberId: MemberId, bytes: Uint8Array) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const avatarId = AvatarId.make(randomUUID())
      yield* restore(store.saveAvatar(memberId, avatarId, bytes))
      const before = yield* records
        .replace(memberId, avatarId)
        .pipe(Effect.onError(() => store.removeAvatar(memberId, avatarId)))
      if (Option.isSome(before)) {
        yield* store.removeAvatar(memberId, before.value)
      }
      return avatarId
    })
  )

export const removeAvatar = ({ store, records }: Avatars, memberId: MemberId) =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const before = yield* records.remove(memberId)
      if (Option.isSome(before)) {
        yield* store.removeAvatar(memberId, before.value)
      }
    })
  )

/** A file this young may belong to an upload whose record is not written yet. */
const unrecordedGrace = Duration.hours(1)

/**
 * Deletes the pictures no Member has: those of a deleted account, whose record went with it, and
 * any a stopped process left behind.
 */
export const sweepAvatars = ({ store, records }: Avatars) =>
  Effect.gen(function* () {
    // The files are listed first: a picture recorded after that is not in the list.
    const stored = yield* store.avatars
    const recorded = yield* records.all
    const before = (yield* Clock.currentTimeMillis) - Duration.toMillis(unrecordedGrace)
    const orphans = stored.filter((file) => !recorded.has(file.avatarId) && file.modifiedAt < before)
    yield* Effect.forEach(orphans, (file) => store.removeAvatar(file.memberId, file.avatarId), {
      concurrency: 4,
      discard: true
    })
    return { avatarsSwept: orphans.length }
  }).pipe(Effect.withSpan("Avatars.sweep"))
