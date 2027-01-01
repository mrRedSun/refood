import { AvatarRepository, ChatPhotoRepository, purgeExpired } from "@refood/db"
import { MediaStore, sweepAvatars, sweepChatPhotos } from "@refood/mcp-server"
import { Cause, Effect, Layer, Predicate, Schedule } from "effect"

const interval = "6 hours"

/** What went wrong, by its kind alone: a message can hold a path or an id. */
const nameOf = (error: unknown): string => {
  if (Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag)) return error._tag
  return Predicate.isError(error) ? error.name : "Unknown"
}

/**
 * The purge job of docs/ARCHITECTURE.md, "Keeping and purging history": once as the api starts, and
 * then every six hours. A run that fails or dies is logged by the name of what went wrong alone,
 * and the next one finishes its work. Only an interruption ends the schedule.
 */
export const purgeOnSchedule = <R>(purge: Effect.Effect<object, { readonly _tag: string }, R>) =>
  purge.pipe(
    Effect.flatMap((report) => Effect.logInfo("purged expired data").pipe(Effect.annotateLogs({ ...report }))),
    Effect.catchCause((cause) =>
      Cause.hasInterrupts(cause)
        ? Effect.interrupt
        : Effect.logWarning("purging expired data failed").pipe(
            Effect.annotateLogs({ errorTag: nameOf(Cause.squash(cause)) })
          )
    ),
    Effect.repeat(Schedule.spaced(interval)),
    Effect.forkScoped
  )

export const PurgeSchedule = Layer.effectDiscard(purgeOnSchedule(purgeExpired))

/** Deletes, on the same schedule, the picture files that no Member has any more. */
export const AvatarSweepSchedule = Layer.effectDiscard(
  Effect.gen(function* () {
    const store = yield* MediaStore
    const records = yield* AvatarRepository
    yield* purgeOnSchedule(sweepAvatars({ store, records }))
  })
)

/** Removes, on the same schedule, the chat photos never sent and the files of deleted chats. */
export const ChatPhotoSweepSchedule = Layer.effectDiscard(
  Effect.gen(function* () {
    const store = yield* MediaStore
    const records = yield* ChatPhotoRepository
    yield* purgeOnSchedule(sweepChatPhotos({ store, records }))
  })
)
