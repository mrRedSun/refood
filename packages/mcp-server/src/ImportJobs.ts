import { NotFound } from "@refood/db"
import { type HouseholdId, ImportJobId, type ImportSource } from "@refood/domain"
import { ImportJob, type ImportUpdate } from "@refood/importer"
import { Context, Effect, Layer, Option, Ref, Scope, Semaphore, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { FeatureUnavailable } from "./Errors.ts"

/** Model calls and downloads are expensive, so only this many imports run at once; the rest wait. */
const maxRunningImports = 2

/** ImportJobs by handle: starting one returns at once, and its progress is read separately. */
export class ImportJobs extends Context.Service<
  ImportJobs,
  {
    readonly start: (householdId: HouseholdId, source: ImportSource) => Effect.Effect<ImportJobId, FeatureUnavailable>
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
   * Runs jobs in this process and keeps the latest update of the last `capacity` of them. A restart
   * forgets them; keeping them across restarts is the video pipeline's job (issue #15).
   */
  static readonly layerInMemory = (capacity: number) =>
    Layer.effect(
      ImportJobs,
      Effect.gen(function* () {
        const importer = yield* ImportJob
        const scope = yield* Scope.Scope
        const running = yield* Semaphore.make(maxRunningImports)
        const jobs = yield* Ref.make(
          new Map<ImportJobId, { readonly householdId: HouseholdId; readonly update: ImportUpdate }>()
        )
        const save = (id: ImportJobId, householdId: HouseholdId, update: ImportUpdate) =>
          Ref.update(jobs, (current) => {
            const next = new Map(current).set(id, { householdId, update })
            for (const oldest of next.keys()) {
              if (next.size <= capacity) {
                break
              }
              next.delete(oldest)
            }
            return next
          })

        return ImportJobs.of({
          start: (householdId, source) =>
            Effect.gen(function* () {
              const id = ImportJobId.make(randomUUID())
              yield* save(id, householdId, { _tag: "Progress", stage: { _tag: "Validating" } })
              yield* importer.run(source).pipe(
                Stream.runForEach((update) => save(id, householdId, update)),
                running.withPermits(1),
                Effect.forkIn(scope)
              )
              return id
            }),
          status: (householdId, id) =>
            Effect.flatMap(Ref.get(jobs), (current) =>
              Option.fromNullishOr(current.get(id)).pipe(
                Option.filter((job) => job.householdId === householdId),
                Option.match({
                  onNone: () => Effect.fail(new NotFound({ kind: "ImportJob" })),
                  onSome: (job) => Effect.succeed(job.update)
                })
              )
            )
        })
      })
    )
}
