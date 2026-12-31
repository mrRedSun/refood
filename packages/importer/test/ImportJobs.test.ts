import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { HouseholdId, ImportSource, RecipeCatalogue } from "@refood/domain"
import { Effect, Layer, Schema, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import type { ImportUpdate } from "../src/Draft.ts"
import { GuardedFetch } from "../src/GuardedFetch.ts"
import { ImportJob } from "../src/ImportJob.ts"
import { defaultImportJobsLimits, ImportJobs, type ImportJobsLimits } from "../src/ImportJobs.ts"
import { VideoCollector } from "../src/VideoCollector.ts"
import { fakeTools } from "./fakeTools.ts"
import { existsSync, readFileSync } from "node:fs"

const household = Schema.decodeUnknownSync(HouseholdId)("7f9c24e8-3b12-4fef-91e0-000000000001")
const neighbours = Schema.decodeUnknownSync(HouseholdId)("7f9c24e8-3b12-4fef-91e0-000000000002")
const video = ImportSource.cases.Video.make({ url: "https://www.instagram.com/reel/Abc123/" })

/** A job whose download never ends, over real subprocesses. */
const world = (limits: ImportJobsLimits = defaultImportJobsLimits) =>
  Effect.gen(function* () {
    const tools = yield* fakeTools({ media: "hang" })
    const layer = ImportJobs.layerWith(limits).pipe(
      Layer.provide(ImportJob.layer),
      Layer.provide([
        Layer.effect(
          LanguageModel.LanguageModel,
          LanguageModel.make({ generateText: () => Effect.never, streamText: () => Stream.empty })
        ),
        Layer.succeed(GuardedFetch, { get: () => Effect.never }),
        Layer.succeed(RecipeCatalogue, { search: () => Effect.succeed([]) }),
        VideoCollector.layerWith(tools.settings)
      ]),
      Layer.provide(NodeServices.layer)
    )
    const downloading = Effect.sleep("20 millis").pipe(Effect.repeat({ until: () => tools.read("pid").endsWith("\n") }))
    return { tools, layer, downloading }
  })

const tag = (update: ImportUpdate) =>
  update._tag === "Progress" ? update.stage._tag : update._tag === "Failed" ? update.reason : update._tag

const running = (pid: number): boolean => {
  const stat = `/proc/${String(pid)}/stat`
  return existsSync(stat) && !readFileSync(stat, "utf8").includes(") Z ")
}

describe("ImportJobs", () => {
  it.live("hands back a job at once, resumes a reconnecting reader, and cancel cleans everything up", () =>
    Effect.gen(function* () {
      const { tools, layer, downloading } = yield* world()
      yield* Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(household, video)
        yield* downloading
        const first = yield* jobs.updates(household, id).pipe(Stream.take(1), Stream.runCollect)
        assert.deepStrictEqual(first.map(tag), ["Downloading"])
        // The first reader has gone; the job goes on, and a second one starts from the saved stage.
        const child = Number(tools.read("pid"))
        assert.isTrue(running(child))
        const again = yield* jobs.updates(household, id).pipe(Stream.take(1), Stream.runCollect)
        assert.deepStrictEqual(again.map(tag), ["Downloading"])

        yield* jobs.cancel(household, id)
        assert.isFalse(running(child))
        assert.deepStrictEqual(tools.leftovers(), [])
        const after = yield* jobs.updates(household, id).pipe(Stream.runCollect)
        assert.deepStrictEqual(after.map(tag), ["cancelled"])
      }).pipe(Effect.provide(layer))
    })
  )

  it.live("refuses another Household's reader and canceller", () =>
    Effect.gen(function* () {
      const { layer } = yield* world()
      yield* Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const id = yield* jobs.start(household, video)
        const read = yield* Effect.flip(jobs.updates(neighbours, id).pipe(Stream.runCollect))
        const cancel = yield* Effect.flip(jobs.cancel(neighbours, id))
        assert.deepStrictEqual([read._tag, cancel._tag], ["ImportJobNotFound", "ImportJobNotFound"])
      }).pipe(Effect.provide(layer))
    })
  )

  it.live("takes no more jobs than its limit, until one ends", () =>
    Effect.gen(function* () {
      const { layer } = yield* world({ maxActive: 1, maxFinished: 1 })
      yield* Effect.gen(function* () {
        const jobs = yield* ImportJobs
        const first = yield* jobs.start(household, video)
        assert.strictEqual((yield* Effect.flip(jobs.start(household, video)))._tag, "ImportJobsBusy")
        yield* jobs.cancel(household, first)
        const second = yield* jobs.start(household, video)
        yield* jobs.cancel(household, second)
        // Only the newest finished job is kept.
        assert.strictEqual((yield* Effect.flip(jobs.cancel(household, first)))._tag, "ImportJobNotFound")
      }).pipe(Effect.provide(layer))
    })
  )
})
