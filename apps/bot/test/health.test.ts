import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { PollHealth } from "../src/Health.ts"

describe("the health of long polling", () => {
  it.effect("turns unhealthy after failures in a row or a long silence, and recovers", () =>
    Effect.gen(function* () {
      const health = yield* PollHealth
      assert.isTrue(yield* health.healthy)
      yield* Effect.repeat(health.failed, { times: 4 })
      assert.isFalse(yield* health.healthy)
      yield* health.succeeded
      assert.isTrue(yield* health.healthy)
      yield* TestClock.adjust("181 seconds")
      assert.isFalse(yield* health.healthy)
    }).pipe(Effect.provide(PollHealth.layer))
  )
})
