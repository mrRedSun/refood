import { HouseholdId, type ImportJob, ImportJobId, ImportSource, ImportStage, MemberId, RecipeId } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** An ImportJob with the draft it read. A job that saved its Recipe holds no draft any more. */
export interface StoredImportJob extends ImportJob {
  /** `packages/importer` owns the draft's shape, so it is JSON here. */
  readonly draft: Option.Option<Schema.Json>
}

const JobRow = Schema.Struct({
  id: ImportJobId,
  household_id: HouseholdId,
  requested_by: MemberId,
  source: ImportSource,
  stage: ImportStage,
  recipe_id: Schema.NullOr(RecipeId),
  draft: Schema.NullOr(Schema.Json),
  created_at: Schema.DateTimeUtcFromDate
})

const toJob = (row: typeof JobRow.Type): StoredImportJob => ({
  id: row.id,
  householdId: row.household_id,
  requestedBy: row.requested_by,
  source: row.source,
  stage: row.stage,
  recipeId: Option.fromNullOr(row.recipe_id),
  draft: Option.fromNullOr(row.draft),
  createdAt: row.created_at
})

const encodeSource = Schema.encodeEffect(ImportSource)
const encodeStage = Schema.encodeEffect(ImportStage)

/** The processes that run ImportJobs. */
export type ImportRunner = "api" | "bot"

/**
 * ImportJobs in Postgres, always scoped by Household. A job that has ended stays as it ended: a
 * late update, such as a cancel that lost the race, changes nothing.
 */
export class ImportJobStore extends Context.Service<
  ImportJobStore,
  {
    /** Stores a new job in its first stage. */
    readonly create: (job: {
      readonly id: ImportJobId
      readonly householdId: HouseholdId
      readonly requestedBy: MemberId
      readonly source: ImportSource
      /** The process that runs it. */
      readonly runner: ImportRunner
    }) => Effect.Effect<void>
    /** Records the stage a running job reached, with the draft when it has one. */
    readonly record: (
      householdId: HouseholdId,
      id: ImportJobId,
      stage: ImportStage,
      draft: Option.Option<Schema.Json>
    ) => Effect.Effect<void>
    /**
     * Completes a job that runs or waits for input with the Recipe `create` saves, in one
     * transaction, so a job never saves two Recipes. False when the job had already ended.
     */
    readonly complete: <R>(
      householdId: HouseholdId,
      id: ImportJobId,
      create: Effect.Effect<RecipeId, never, R>
    ) => Effect.Effect<boolean, never, R>
    readonly get: (householdId: HouseholdId, id: ImportJobId) => Effect.Effect<Option.Option<StoredImportJob>>
    /**
     * Ends every job the runner still has running, whichever Household's. A process calls it as it
     * starts, when a running job of its own can only be one an earlier run left behind. The other
     * process's jobs are left alone. Answers how many there were.
     */
    readonly failUnfinished: (runner: ImportRunner) => Effect.Effect<number>
  }
>()("@refood/db/ImportJobStore") {}

export const ImportJobStoreLive = Layer.effect(
  ImportJobStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const running = sql`stage->>'_tag' NOT IN ('Completed', 'NeedsInput', 'Failed')`
    const stageJson = (stage: ImportStage) =>
      Effect.map(Effect.orDie(encodeStage(stage)), (encoded) => sql`${JSON.stringify(encoded)}::jsonb`)

    return ImportJobStore.of({
      create: Effect.fn("ImportJobStore.create")(function* (job) {
        const source = yield* Effect.orDie(encodeSource(job.source))
        yield* sql`
          INSERT INTO import_jobs (id, household_id, requested_by, source, stage, runner)
          VALUES (
            ${job.id}, ${job.householdId}, ${job.requestedBy}, ${JSON.stringify(source)}::jsonb,
            ${yield* stageJson(ImportStage.cases.Validating.make({}))}, ${job.runner}
          )
        `.pipe(Effect.orDie)
      }),
      record: Effect.fn("ImportJobStore.record")(function* (householdId, id, stage, draft) {
        const draftJson = Option.match(draft, { onNone: () => null, onSome: (value) => JSON.stringify(value) })
        yield* sql`
          UPDATE import_jobs
          SET stage = ${yield* stageJson(stage)}, draft = ${draftJson}::jsonb, updated_at = now()
          WHERE id = ${id} AND household_id = ${householdId} AND ${running}
        `.pipe(Effect.orDie)
      }),
      complete: <R>(householdId: HouseholdId, id: ImportJobId, create: Effect.Effect<RecipeId, never, R>) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const open = yield* sql`
                SELECT id FROM import_jobs
                WHERE id = ${id} AND household_id = ${householdId}
                  AND stage->>'_tag' NOT IN ('Completed', 'Failed')
                FOR UPDATE
              `
              if (open.length === 0) {
                return false
              }
              const recipeId = yield* create
              yield* sql`
                UPDATE import_jobs
                SET stage = ${yield* stageJson(ImportStage.cases.Completed.make({}))}, recipe_id = ${recipeId},
                  draft = NULL, updated_at = now()
                WHERE id = ${id}
              `
              return true
            })
          )
          .pipe(Effect.orDie, Effect.withSpan("ImportJobStore.complete")),
      get: Effect.fn("ImportJobStore.get")(function* (householdId, id) {
        const rows = yield* sql`
          SELECT id, household_id, requested_by, source, stage, recipe_id, draft, created_at
          FROM import_jobs
          WHERE id = ${id} AND household_id = ${householdId}
        `.pipe(Effect.orDie)
        const row = yield* Effect.transposeOption(
          Option.map(Option.fromNullishOr(rows[0]), Schema.decodeUnknownEffect(JobRow))
        ).pipe(Effect.orDie)
        return Option.map(row, toJob)
      }),
      failUnfinished: Effect.fn("ImportJobStore.failUnfinished")(function* (runner) {
        const rows = yield* sql`
          UPDATE import_jobs
          SET stage = ${yield* stageJson(ImportStage.cases.Failed.make({ reason: "cancelled" }))}, updated_at = now()
          WHERE ${running} AND runner = ${runner}
          RETURNING id
        `.pipe(Effect.orDie)
        return rows.length
      })
    })
  })
)
