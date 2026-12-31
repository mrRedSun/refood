// Jobs that outlive the request that started them: a handle at once, progress by handle, cancel.
import { type HouseholdId, ImportJobId, type ImportSource, ImportStage } from "@refood/domain"
import { Context, Data, Effect, FiberMap, Layer, Stream, SubscriptionRef } from "effect"
import { ImportUpdate } from "./Draft.ts"
import { ImportJob } from "./ImportJob.ts"

/** No such job for this Household. Another Household's job reads the same way. */
export class ImportJobNotFound extends Data.TaggedError("ImportJobNotFound") {}

/** As many jobs as are allowed are already running or waiting. */
export class ImportJobsBusy extends Data.TaggedError("ImportJobsBusy") {}

export interface ImportJobsLimits {
  /** Jobs running or waiting at once. */
  readonly maxActive: number
  /** Finished jobs kept, so a client that reconnects late still learns the outcome. */
  readonly maxFinished: number
}

export const defaultImportJobsLimits: ImportJobsLimits = { maxActive: 20, maxFinished: 200 }

/**
 * Hears of a job before its readers do, so a reader told of an update can already find it stored.
 * It runs in the job's fiber, one call at a time.
 */
export interface ImportRecorder {
  /** Runs once the job has its slot, before the job begins. */
  readonly started: (id: ImportJobId) => Effect.Effect<void>
  /**
   * Runs for each update until the job has ended. When it dies on one, the job ends as failed.
   */
  readonly updated: (id: ImportJobId, update: ImportUpdate) => Effect.Effect<void>
}

const noRecorder: ImportRecorder = { started: () => Effect.void, updated: () => Effect.void }

const isFinished = (update: ImportUpdate): boolean => update._tag !== "Progress"

const cancelled = ImportUpdate.cases.Failed.make({ reason: "cancelled" })

interface Job {
  readonly householdId: HouseholdId
  readonly recorder: ImportRecorder
  /** The latest update, which carries the stage to resume from. */
  readonly latest: SubscriptionRef.SubscriptionRef<ImportUpdate>
}

export class ImportJobs extends Context.Service<
  ImportJobs,
  {
    /** Returns the job's id at once; the job runs in its own fiber. */
    readonly start: (
      householdId: HouseholdId,
      source: ImportSource,
      recorder?: ImportRecorder
    ) => Effect.Effect<ImportJobId, ImportJobsBusy>
    /**
     * The latest update, then each one after it, ending with the outcome. Closing the stream leaves
     * the job running, so a client can subscribe again.
     */
    readonly updates: (householdId: HouseholdId, id: ImportJobId) => Stream.Stream<ImportUpdate, ImportJobNotFound>
    /** Interrupts the job, which ends its subprocesses and removes its directory. */
    readonly cancel: (householdId: HouseholdId, id: ImportJobId) => Effect.Effect<void, ImportJobNotFound>
  }
>()("@refood/importer/ImportJobs") {
  static readonly layerWith = (limits: ImportJobsLimits) =>
    Layer.effect(
      ImportJobs,
      Effect.gen(function* () {
        const importer = yield* ImportJob
        const fibers = yield* FiberMap.make<ImportJobId>()
        // Kept in memory, in start order: a restart forgets them.
        const jobs = new Map<ImportJobId, Job>()
        const active = new Set<ImportJobId>()

        /** Frees a finished job's slot, and forgets the oldest finished jobs beyond the limit. */
        const retire = (id: ImportJobId) => {
          if (!active.delete(id)) {
            return
          }
          const finished = [...jobs.keys()].filter((key) => !active.has(key))
          for (const old of finished.slice(0, Math.max(0, finished.length - limits.maxFinished))) {
            jobs.delete(old)
          }
        }

        /**
         * Records an update, then publishes it. A job's first outcome stands: cancelling a finished
         * job changes nothing. A failure is published even when it cannot be recorded, so no reader
         * waits forever.
         */
        const publish = (id: ImportJobId, job: Job, update: ImportUpdate) =>
          Effect.gen(function* () {
            if (isFinished(yield* SubscriptionRef.get(job.latest))) {
              return
            }
            const recorded = job.recorder.updated(id, update)
            yield* update._tag === "Failed"
              ? Effect.catchDefect(recorded, () => Effect.logError("import outcome not recorded"))
              : recorded
            yield* SubscriptionRef.set(job.latest, update)
            if (isFinished(update)) {
              retire(id)
            }
          })

        const find = (householdId: HouseholdId, id: ImportJobId) =>
          Effect.suspend(() => {
            const job = jobs.get(id)
            return job?.householdId === householdId ? Effect.succeed(job) : Effect.fail(new ImportJobNotFound())
          })

        const start = Effect.fn("ImportJobs.start")(function* (
          householdId: HouseholdId,
          source: ImportSource,
          recorder: ImportRecorder = noRecorder
        ) {
          const id = ImportJobId.make(yield* Effect.sync(() => globalThis.crypto.randomUUID()))
          const job: Job = {
            householdId,
            recorder,
            latest: yield* SubscriptionRef.make<ImportUpdate>(
              ImportUpdate.cases.Progress.make({ stage: ImportStage.cases.Validating.make({}) })
            )
          }
          // One synchronous step, so concurrent starts cannot pass the limit together.
          yield* Effect.suspend(() => {
            if (active.size >= limits.maxActive) {
              return Effect.fail(new ImportJobsBusy())
            }
            jobs.set(id, job)
            active.add(id)
            return Effect.void
          })
          yield* recorder.started(id).pipe(
            Effect.onError(() =>
              Effect.sync(() => {
                active.delete(id)
                jobs.delete(id)
              })
            )
          )
          yield* FiberMap.run(
            fibers,
            id,
            importer.run(source).pipe(
              Stream.runForEach((update) => publish(id, job, update)),
              // A defect in the pipeline must not leave a subscriber waiting forever.
              Effect.catchDefect(() =>
                publish(id, job, ImportUpdate.cases.Failed.make({ reason: "sourceUnavailable" })).pipe(
                  Effect.andThen(Effect.logError("import job died"))
                )
              ),
              // Cancellation and shutdown, after the pipeline has released what it held.
              Effect.onInterrupt(() => publish(id, job, cancelled))
            )
          )
          return id
        })

        const updates = (householdId: HouseholdId, id: ImportJobId) =>
          Stream.unwrap(
            find(householdId, id).pipe(
              Effect.map((job) => SubscriptionRef.changes(job.latest).pipe(Stream.takeUntil(isFinished)))
            )
          )

        const cancel = Effect.fn("ImportJobs.cancel")(function* (householdId: HouseholdId, id: ImportJobId) {
          const job = yield* find(householdId, id)
          // Waits for the fiber, so its subprocesses and directory are gone when this returns.
          yield* FiberMap.remove(fibers, id)
          // For a job cancelled before its fiber ran.
          yield* publish(id, job, cancelled)
        })

        return ImportJobs.of({ start, updates, cancel })
      })
    )

  /** Needs `ImportJob`. */
  static readonly layer = ImportJobs.layerWith(defaultImportJobsLimits)
}
