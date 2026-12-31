import { NotFound } from "@refood/db"
import type { HouseholdId, ImportJobId, ImportSource } from "@refood/domain"
import {
  defaultImportJobsLimits,
  ImportJob,
  ImportJobs as ImporterJobs,
  type ImportJobsBusy,
  type ImportUpdate
} from "@refood/importer"
import { Context, Effect, Layer, Semaphore, Stream } from "effect"
import { FeatureUnavailable } from "./Errors.ts"

/** Model calls and downloads are expensive, so only this many imports run at once; the rest wait. */
const maxRunningImports = 2

/** The importer, running at most `maxRunningImports` jobs at once. */
const runningAtMostTwo = Layer.effect(
  ImportJob,
  Effect.gen(function* () {
    const importer = yield* ImportJob
    const running = yield* Semaphore.make(maxRunningImports)
    return ImportJob.of({
      run: (source) => {
        const job = importer.run(source)
        return Stream.unwrap(
          Effect.as(
            Effect.acquireRelease(running.take(1), () => running.release(1)),
            job
          )
        )
      }
    })
  })
)

/** ImportJobs by handle: starting one returns at once, and its progress is read separately. */
export class ImportJobs extends Context.Service<
  ImportJobs,
  {
    readonly start: (
      householdId: HouseholdId,
      source: ImportSource
    ) => Effect.Effect<ImportJobId, ImportJobsBusy | FeatureUnavailable>
    readonly status: (
      householdId: HouseholdId,
      id: ImportJobId
    ) => Effect.Effect<ImportUpdate, NotFound | FeatureUnavailable>
  }
>()("@refood/mcp-server/ImportJobs") {
  /** For a deployment without an importer. */
  static readonly unavailable = Layer.succeed(ImportJobs, {
    start: () => Effect.fail(new FeatureUnavailable({ feature: "import" })),
    status: () => Effect.fail(new FeatureUnavailable({ feature: "import" }))
  })

  /**
   * Over the importer's own `ImportJobs`, which runs jobs in this process and keeps the last
   * `capacity` finished ones. A restart forgets them. Needs `ImportJob`.
   */
  static readonly layerInMemory = (capacity: number) =>
    Layer.effect(
      ImportJobs,
      Effect.gen(function* () {
        const jobs = yield* ImporterJobs
        return ImportJobs.of({
          start: (householdId, source) => jobs.start(householdId, source),
          status: (householdId, id) =>
            jobs.updates(householdId, id).pipe(
              // The first update is the latest one.
              Stream.runHead,
              Effect.flatMap((latest) => Effect.fromOption(latest, () => new NotFound({ kind: "ImportJob" }))),
              Effect.catchTag("ImportJobNotFound", () => Effect.fail(new NotFound({ kind: "ImportJob" })))
            )
        })
      })
    ).pipe(
      Layer.provide(ImporterJobs.layerWith({ ...defaultImportJobsLimits, maxFinished: capacity })),
      Layer.provide(runningAtMostTwo)
    )
}
