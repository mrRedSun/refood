import { assert, describe, it } from "@effect/vitest"
import type { StoredImportJob } from "@refood/db"
import { type ImportJobId, ImportSource, ImportStage, Servings } from "@refood/domain"
import { ImportJob, type ImportDraft, ImportUpdate } from "@refood/importer"
import { Deferred, Effect, Fiber, FileSystem, Layer, Option, Stream } from "effect"
import { ImportJobs, type ImportStatus, type PhotoSpace } from "../src/index.ts"
import { fakeHouseholdData, fakeImportStore, home, makeWorld, neighbour, soup, type World } from "./support/Fakes.ts"

const draft: ImportDraft = {
  ...soup,
  servings: Option.some(soup.servings),
  sourceUrl: Option.none(),
  grounding: []
}
const withoutServings: ImportDraft = { ...draft, servings: Option.none() }

const text = ImportSource.cases.Text.make({ text: "Борщ: буряк, капуста" })
const extracting = ImportUpdate.cases.Progress.make({ stage: ImportStage.cases.Extracting.make({}) })
const completed = ImportUpdate.cases.Completed.make({ draft })
const waiting = ImportUpdate.cases.NeedsInput.make({ ask: "enterServings", draft: withoutServings })

const stages = (updates: readonly ImportStatus[]) => updates.map((update) => update.stage._tag)

interface Setup {
  readonly world?: World
  readonly rows?: Map<ImportJobId, StoredImportJob>
  readonly run: (source: ImportSource) => Stream.Stream<ImportUpdate>
  readonly files?: Partial<FileSystem.FileSystem>
  readonly photos?: PhotoSpace
}

const inJobs = <A, E>(setup: Setup, effect: Effect.Effect<A, E, ImportJobs>) =>
  effect.pipe(
    Effect.provide(
      (setup.photos === undefined ? ImportJobs.layerFor("api") : ImportJobs.layerWith("api", setup.photos)).pipe(
        Layer.provide([
          Layer.succeed(ImportJob, { run: setup.run }),
          fakeImportStore(setup.rows),
          fakeHouseholdData(setup.world ?? makeWorld()),
          FileSystem.layerNoop(setup.files ?? {})
        ])
      )
    )
  )

/** Follows a job to its end. */
const follow = (id: ImportJobId) =>
  Effect.flatMap(ImportJobs, (jobs) => Stream.runCollect(jobs.updates(home.householdId, id)))

describe("ImportJobs", () => {
  it.effect("saves the Recipe of a Member's own import, once, and names it to every later reader", () => {
    const world = makeWorld()
    return inJobs(
      { world, run: () => Stream.make(extracting, completed) },
      Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(home, text, "saveRecipe")
        const last = (yield* follow(id)).at(-1)
        const [recipeId] = [...world.recipes.keys()]
        assert.deepStrictEqual(last, {
          stage: ImportStage.cases.Completed.make({}),
          recipeId: Option.fromUndefinedOr(recipeId),
          draft: Option.none()
        })
        assert.strictEqual(world.recipes.size, 1)
        // The Member's own act, so no AgentCheckpoint is opened for it.
        assert.strictEqual(world.checkpoints.size, 0)
        yield* jobs.cancel(home.householdId, id)
        assert.deepStrictEqual(yield* follow(id), last === undefined ? [] : [last])
      })
    )
  })

  it.effect("keeps the draft of an import a tool started, and saves nothing", () => {
    const world = makeWorld()
    return inJobs(
      { world, run: () => Stream.make(extracting, completed) },
      Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(home, text, "keepDraft")
        assert.deepStrictEqual((yield* follow(id)).at(-1)?.draft, Option.some(draft))
        assert.strictEqual(world.recipes.size, 0)
      })
    )
  })

  it.effect("waits for the servings a source did not state, then saves with them", () => {
    const world = makeWorld()
    return inJobs(
      { world, run: () => Stream.make(waiting) },
      Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(home, text, "saveRecipe")
        assert.strictEqual(stages(yield* follow(id)).at(-1), "NeedsInput")
        const six = Servings.make(6)
        assert.strictEqual((yield* Effect.flip(jobs.supplyServings(neighbour, id, six)))._tag, "NotFound")
        const done = yield* jobs.supplyServings(home, id, six)
        assert.strictEqual(done.stage._tag, "Completed")
        assert.deepStrictEqual(
          [...world.recipes.values()].map((row) => row.recipe.content.servings),
          [six]
        )
        assert.strictEqual((yield* Effect.flip(jobs.supplyServings(home, id, six)))._tag, "ImportNotWaiting")
        assert.strictEqual(world.recipes.size, 1)
      })
    )
  })

  it.effect("goes on without its readers, and a new reader starts from the latest stage", () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<undefined>()
      yield* inJobs(
        {
          run: () =>
            Stream.concat(Stream.make(extracting), Stream.fromEffect(Effect.as(Deferred.await(release), completed)))
        },
        Effect.gen(function* () {
          const jobs = yield* ImportJobs
          const id = yield* jobs.start(home, text, "saveRecipe")
          const updates = jobs.updates(home.householdId, id)
          yield* updates.pipe(
            Stream.takeUntil((update) => update.stage._tag === "Extracting"),
            Stream.runDrain
          )
          const reader = yield* Effect.forkChild(Stream.runCollect(updates))
          yield* Effect.yieldNow
          yield* Deferred.succeed(release, undefined)
          assert.deepStrictEqual(stages(yield* Fiber.join(reader)), ["Extracting", "Completed"])
        })
      )
    })
  )

  it.effect("cancels a running job, and hides every job from another Household", () =>
    inJobs(
      { run: () => Stream.never },
      Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(home, text, "saveRecipe")
        for (const refused of [
          jobs.status(neighbour.householdId, id),
          jobs.cancel(neighbour.householdId, id),
          Stream.runDrain(jobs.updates(neighbour.householdId, id))
        ]) {
          assert.strictEqual((yield* Effect.flip(refused))._tag, "NotFound")
        }
        yield* jobs.cancel(home.householdId, id)
        assert.deepStrictEqual(
          (yield* jobs.status(home.householdId, id)).stage,
          ImportStage.cases.Failed.make({ reason: "cancelled" })
        )
      })
    )
  )

  it.effect("ends the jobs an earlier process left running", () => {
    const rows = new Map<ImportJobId, StoredImportJob>()
    return Effect.gen(function* () {
      const id = yield* inJobs(
        { rows, run: () => Stream.never },
        Effect.flatMap(ImportJobs, (jobs) => jobs.start(home, text, "saveRecipe"))
      )
      // As a killed process leaves it: the graceful stop above had recorded the end already.
      const row = rows.get(id)
      assert.strictEqual(row?.stage._tag, "Failed")
      if (row !== undefined) {
        rows.set(id, { ...row, stage: ImportStage.cases.Extracting.make({}) })
      }
      const after = yield* inJobs({ rows, run: () => Stream.never }, follow(id))
      assert.deepStrictEqual(stages(after), ["Failed"])
    })
  })

  it.effect("deletes an uploaded photo when its job ends, however it ends", () => {
    const written: string[] = []
    const removed: string[] = []
    const files = {
      makeTempDirectory: () => Effect.succeed("/tmp/photo-1"),
      writeFile: (path: string) => Effect.sync(() => void written.push(path)),
      remove: (path: string) => Effect.sync(() => void removed.push(path))
    }
    return inJobs(
      { files, run: () => Stream.make(ImportUpdate.cases.Failed.make({ reason: "noRecipeFound" })) },
      Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.startPhoto(home, new Uint8Array([1]))
        assert.deepStrictEqual(stages(yield* follow(id)).at(-1), "Failed")
        assert.deepStrictEqual([written, removed], [["/tmp/photo-1/photo"], ["/tmp/photo-1"]])
      })
    )
  })

  it.effect("keeps the photos waiting for their imports within their space, and frees it as each job ends", () => {
    const directories: (string | undefined)[] = []
    const files = {
      makeTempDirectory: (options?: { readonly directory?: string | undefined }) =>
        Effect.sync(() => {
          directories.push(options?.directory)
          return `/space/photo-${String(directories.length)}`
        }),
      writeFile: () => Effect.void,
      remove: () => Effect.void
    }
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<undefined>()
      const run = () =>
        Stream.fromEffect(Deferred.await(gate)).pipe(
          Stream.as(ImportUpdate.cases.Failed.make({ reason: "noRecipeFound" }))
        )
      yield* inJobs(
        { files, run, photos: { bytes: 10, directory: Option.some("/space") } },
        Effect.gen(function* () {
          const jobs = yield* ImportJobs
          const first = yield* jobs.startPhoto(home, new Uint8Array(6))
          const refused = yield* Effect.flip(jobs.startPhoto(home, new Uint8Array(6)))
          assert.strictEqual(refused._tag, "ImportJobsBusy")
          const small = yield* jobs.startPhoto(home, new Uint8Array(4))
          yield* Deferred.succeed(gate, undefined)
          yield* follow(first)
          yield* follow(small)
          yield* jobs.startPhoto(home, new Uint8Array(10))
          assert.deepStrictEqual(directories, ["/space", "/space", "/space"])
        })
      )
    })
  })
})
