import {
  ChangeContext,
  type HouseholdScope,
  type ImportRunner,
  ImportJobStore,
  NotFound,
  type StoredImportJob
} from "@refood/db"
import {
  type HouseholdId,
  type ImportJobId,
  ImportNotWaiting,
  ImportSource,
  ImportStage,
  RecipeId,
  type Servings
} from "@refood/domain"
import {
  ImportDraft,
  ImportJob,
  ImportJobs as ImporterJobs,
  ImportJobsBusy,
  type ImportRecorder,
  type ImportUpdate,
  stageOf,
  toRecipeContent,
  videoConfig
} from "@refood/importer"
import { Context, Effect, FileSystem, Layer, Option, Schedule, Schema, Semaphore, Stream } from "effect"
import { HouseholdData } from "./HouseholdData.ts"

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

/** The Member who asks, with the Household they act in. */
type Caller = HouseholdScope["Service"]

/**
 * Where uploaded photos wait for their import, and how many bytes they may take there together. The
 * video importer counts the same bytes in the tmpfs it shares with them, so the two cannot overflow it.
 */
export interface PhotoSpace {
  readonly bytes: number
  /** None for the system's temporary directory. */
  readonly directory: Option.Option<string>
}

/**
 * What becomes of a finished draft. A job a Member starts in the app or in refood's chat saves its
 * Recipe by itself. One an outside client starts over `/mcp` keeps the draft, for the client to show
 * and then save with `create_recipe`, which its AgentCheckpoint records.
 */
export type AfterImport = "saveRecipe" | "keepDraft"

/** An ImportJob as it was last saved. */
export const ImportStatus = Schema.Struct({
  stage: ImportStage,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  /** What the job read, until its Recipe is saved. */
  draft: Schema.OptionFromNullOr(ImportDraft)
})
export type ImportStatus = typeof ImportStatus.Type

const hasEnded = ({ stage }: ImportStatus): boolean =>
  stage._tag === "Completed" || stage._tag === "NeedsInput" || stage._tag === "Failed"

const draftOf = (update: ImportUpdate): Option.Option<ImportDraft> =>
  update._tag === "Completed" || update._tag === "NeedsInput" ? Option.some(update.draft) : Option.none()

const encodeDraft = Schema.encodeEffect(Schema.toCodecJson(ImportDraft))
const decodeDraft = Schema.decodeUnknownEffect(Schema.toCodecJson(ImportDraft))

const cancelled = ImportStage.cases.Failed.make({ reason: "cancelled" })

/** A Member's own import: authored by them, recorded in no AgentCheckpoint, and from outside. */
const byMember = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "outside" })

/**
 * ImportJobs by handle, stored in Postgres: starting one returns at once, and its progress is read
 * separately, also after the reader or this process went away. The web app, the agent and `/mcp`
 * share it. Every method takes the caller's Household, and another Household's job is `NotFound`.
 */
export class ImportJobs extends Context.Service<
  ImportJobs,
  {
    readonly start: (
      caller: Caller,
      source: ImportSource,
      after: AfterImport
    ) => Effect.Effect<ImportJobId, ImportJobsBusy>
    /** Starts an import of a photo a Member uploaded. The photo is deleted when the job ends. */
    readonly startPhoto: (caller: Caller, photo: Uint8Array) => Effect.Effect<ImportJobId, ImportJobsBusy>
    readonly status: (householdId: HouseholdId, id: ImportJobId) => Effect.Effect<ImportStatus, NotFound>
    /**
     * The latest saved status, then each later one until the job ends. Closing the stream leaves
     * the job running.
     */
    readonly updates: (householdId: HouseholdId, id: ImportJobId) => Stream.Stream<ImportStatus, NotFound>
    /** Completes a job that waits for its servings: saves its Recipe with them. */
    readonly supplyServings: (
      caller: Caller,
      id: ImportJobId,
      servings: Servings
    ) => Effect.Effect<ImportStatus, NotFound | ImportNotWaiting>
    /** Stops a job. One that has ended stays as it is. */
    readonly cancel: (householdId: HouseholdId, id: ImportJobId) => Effect.Effect<void, NotFound>
  }
>()("@refood/mcp-server/ImportJobs") {
  /**
   * Runs the jobs in this process, stored under `runner`. As it starts it ends the jobs an earlier
   * run of the same process left running, so only one instance per runner may hold this layer.
   * Needs `ImportJob`, `ImportJobStore`, `HouseholdData` and a file system. The photos' space is
   * the one the video import settings give.
   */
  static readonly layerFor = (runner: ImportRunner) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const settings = yield* videoConfig
        return runningAs(runner, { bytes: settings.photoSpaceBytes, directory: settings.tmpDirectory })
      })
    )

  /** As `layerFor`, with the photos' space given. */
  static readonly layerWith = (runner: ImportRunner, photos: PhotoSpace) => runningAs(runner, photos)
}

const runningAs = (runner: ImportRunner, photos: PhotoSpace) =>
  Layer.effect(
    ImportJobs,
    Effect.gen(function* () {
      const jobs = yield* ImporterJobs
      const store = yield* ImportJobStore
      const data = yield* HouseholdData
      const files = yield* FileSystem.FileSystem

      const abandoned = yield* store.failUnfinished(runner)
      if (abandoned > 0) {
        yield* Effect.logWarning("imports abandoned by a restart").pipe(Effect.annotateLogs({ count: abandoned }))
      }

      const toStatus = (job: StoredImportJob): Effect.Effect<ImportStatus> =>
        // This service wrote the draft itself, so one that does not decode is a bug.
        Effect.transposeOption(Option.map(job.draft, decodeDraft)).pipe(
          Effect.orDie,
          Effect.map((draft) => ({ stage: job.stage, recipeId: job.recipeId, draft }))
        )

      const status = Effect.fn("ImportJobs.status")((householdId: HouseholdId, id: ImportJobId) =>
        store.get(householdId, id).pipe(
          Effect.flatMap((found) => Effect.fromOption(found, () => new NotFound({ kind: "ImportJob" }))),
          Effect.flatMap(toStatus)
        )
      )

      /** Saves a draft as the job's Recipe. False when the job had already ended. */
      const saveRecipe = (caller: Caller, id: ImportJobId, draft: ImportDraft) =>
        Effect.gen(function* () {
          const content = yield* Effect.fromOption(toRecipeContent(draft)).pipe(
            Effect.catch(() => Effect.die(new Error("A draft is saved only once it has its servings")))
          )
          const { recipes } = yield* data.forScope(caller)
          return yield* store.complete(
            caller.householdId,
            id,
            Effect.map(byMember(recipes.create(content)), (recipe) => recipe.id)
          )
        })

      const recordStage = (householdId: HouseholdId, id: ImportJobId, update: ImportUpdate) =>
        Effect.transposeOption(Option.map(draftOf(update), encodeDraft)).pipe(
          Effect.orDie,
          Effect.flatMap((draft) => store.record(householdId, id, stageOf(update), draft))
        )

      const recorder = (
        caller: Caller,
        source: ImportSource,
        after: AfterImport,
        release: Effect.Effect<void>
      ): ImportRecorder => ({
        started: (id) =>
          store.create({ id, householdId: caller.householdId, requestedBy: caller.memberId, source, runner }),
        updated: (id, update) => {
          switch (update._tag) {
            case "Progress":
              return recordStage(caller.householdId, id, update)
            case "Completed":
              return after === "saveRecipe"
                ? Effect.andThen(saveRecipe(caller, id, update.draft), release)
                : Effect.andThen(recordStage(caller.householdId, id, update), release)
            case "NeedsInput":
              return Effect.andThen(recordStage(caller.householdId, id, update), release)
            case "Failed":
              // The last chance to say so: until a restart the job would read as still running.
              return recordStage(caller.householdId, id, update).pipe(
                Effect.sandbox,
                Effect.retry({ times: 3, schedule: Schedule.exponential("500 millis") }),
                Effect.catch(Effect.failCause),
                Effect.ensuring(release)
              )
          }
        }
      })

      const start = Effect.fn("ImportJobs.start")((caller: Caller, source: ImportSource, after: AfterImport) =>
        jobs.start(caller.householdId, source, recorder(caller, source, after, Effect.void))
      )

      /** Bytes of photos whose jobs have not ended. A restart starts from none, as tmpfs does. */
      let photoBytes = 0

      // Uninterruptible, so a client that hangs up cannot leave a photo that no job will delete.
      const startPhoto = Effect.fn("ImportJobs.startPhoto")((caller: Caller, photo: Uint8Array) =>
        Effect.gen(function* () {
          // One synchronous step, so concurrent uploads cannot pass the limit together.
          yield* Effect.suspend(() => {
            if (photoBytes + photo.length > photos.bytes) {
              return Effect.fail(new ImportJobsBusy())
            }
            photoBytes += photo.length
            return Effect.void
          })
          const held = { photo: true }
          const free = Effect.sync(() => {
            if (held.photo) {
              held.photo = false
              photoBytes -= photo.length
            }
          })
          const directory = yield* Effect.orDie(
            files.makeTempDirectory({
              prefix: "refood-photo-",
              ...Option.match(photos.directory, { onNone: () => ({}), onSome: (at) => ({ directory: at }) })
            })
          ).pipe(Effect.onError(() => free))
          const release = files.remove(directory, { recursive: true, force: true }).pipe(
            Effect.catch(() => Effect.logWarning("an imported photo was not deleted")),
            Effect.ensuring(free)
          )
          const path = `${directory}/photo`
          const source = ImportSource.cases.Photo.make({ path })
          return yield* files.writeFile(path, photo, { mode: 0o600 }).pipe(
            Effect.orDie,
            Effect.andThen(jobs.start(caller.householdId, source, recorder(caller, source, "saveRecipe", release))),
            Effect.onError(() => release)
          )
        }).pipe(Effect.uninterruptible)
      )

      const updates = (householdId: HouseholdId, id: ImportJobId): Stream.Stream<ImportStatus, NotFound> => {
        const saved = status(householdId, id)
        return Stream.unwrap(
          Effect.map(saved, (first) =>
            hasEnded(first)
              ? Stream.succeed(first)
              : jobs.updates(householdId, id).pipe(
                  // Each update is stored before it is published, so what is read here is at least as new.
                  Stream.mapEffect(() => saved),
                  // The job ended and was forgotten since `first` was read.
                  Stream.catchTag("ImportJobNotFound", () => Stream.fromEffect(saved)),
                  Stream.changesWith((left, right) => left.stage._tag === right.stage._tag),
                  Stream.takeUntil(hasEnded)
                )
          )
        )
      }

      const supplyServings = Effect.fn("ImportJobs.supplyServings")(function* (
        caller: Caller,
        id: ImportJobId,
        servings: Servings
      ) {
        const current = yield* status(caller.householdId, id)
        const draft = yield* Effect.fromOption(
          current.stage._tag === "NeedsInput" ? current.draft : Option.none(),
          () => new ImportNotWaiting()
        )
        // False when another tap or Member answered first.
        if (!(yield* saveRecipe(caller, id, { ...draft, servings: Option.some(servings) }))) {
          yield* Effect.fail(new ImportNotWaiting())
        }
        return yield* status(caller.householdId, id)
      })

      const cancel = Effect.fn("ImportJobs.cancel")(function* (householdId: HouseholdId, id: ImportJobId) {
        yield* status(householdId, id)
        yield* jobs
          .cancel(householdId, id)
          .pipe(Effect.catchTag("ImportJobNotFound", () => store.record(householdId, id, cancelled, Option.none())))
      })

      return ImportJobs.of({ start, startPhoto, status, updates, supplyServings, cancel })
    })
  ).pipe(Layer.provide(ImporterJobs.layer), Layer.provide(runningAtMostTwo))
