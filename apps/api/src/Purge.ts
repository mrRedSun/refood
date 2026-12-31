import { AvatarRepository, purgeExpired } from "@refood/db"
import { MediaStore, sweepAvatars } from "@refood/mcp-server"
import { Effect, Layer, Schedule } from "effect"

const interval = "6 hours"

/**
 * The purge job of docs/ARCHITECTURE.md, "Keeping and purging history": once as the api starts, and
 * then every six hours. A run that fails is logged by its tag, and the next one finishes its work.
 */
export const purgeOnSchedule = <R>(purge: Effect.Effect<object, { readonly _tag: string }, R>) =>
  purge.pipe(
    Effect.flatMap((report) => Effect.logInfo("purged expired data").pipe(Effect.annotateLogs({ ...report }))),
    Effect.catch((error) =>
      Effect.logWarning("purging expired data failed").pipe(Effect.annotateLogs({ errorTag: error._tag }))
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
