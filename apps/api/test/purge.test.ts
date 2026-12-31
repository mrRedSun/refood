import { assert, describe, it } from "@effect/vitest"
import { Data, Effect, Fiber, Logger } from "effect"
import { TestClock } from "effect/testing"
import { purgeOnSchedule } from "../src/Purge.ts"

class DatabaseDown extends Data.TaggedError("DatabaseDown") {}

describe("the purge job", () => {
  it.effect("runs as the api starts and every 6 hours, also after a run that failed", () =>
    Effect.gen(function* () {
      let runs = 0
      yield* purgeOnSchedule(
        Effect.suspend(() => {
          runs += 1
          return runs === 1 ? Effect.fail(new DatabaseDown()) : Effect.succeed({ checkpoints: 0 })
        })
      )
      yield* TestClock.adjust("1 minute")
      assert.strictEqual(runs, 1)
      yield* TestClock.adjust("6 hours")
      assert.strictEqual(runs, 2)
      yield* TestClock.adjust("12 hours")
      assert.strictEqual(runs, 4)
    })
  )

  it.effect("outlives a run that dies, and logs only the name of what killed it", () => {
    const lines: string[] = []
    return Effect.gen(function* () {
      let runs = 0
      yield* purgeOnSchedule(
        Effect.suspend(() => {
          runs += 1
          return runs === 1
            ? Effect.die(new TypeError("no such file: /data/media/members/someone"))
            : Effect.succeed({ avatarsSwept: 0 })
        })
      )
      yield* TestClock.adjust("6 hours")
      assert.strictEqual(runs, 2)
      const log = lines.join("\n")
      assert.include(log, "TypeError")
      assert.notInclude(log, "/data/media")
    }).pipe(Effect.provide(Logger.layer([Logger.make((options) => void lines.push(Logger.formatJson.log(options)))])))
  })

  it.effect("ends when it is interrupted", () =>
    Effect.gen(function* () {
      let runs = 0
      const fiber = yield* purgeOnSchedule(
        Effect.suspend(() => {
          runs += 1
          return Effect.never
        })
      )
      yield* TestClock.adjust("1 minute")
      yield* Fiber.interrupt(fiber)
      yield* TestClock.adjust("12 hours")
      assert.strictEqual(runs, 1)
    })
  )
})
