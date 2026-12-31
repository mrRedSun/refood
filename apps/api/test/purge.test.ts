import { assert, describe, it } from "@effect/vitest"
import { Data, Effect } from "effect"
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
})
