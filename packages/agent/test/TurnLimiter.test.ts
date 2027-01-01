import { assert, describe, it } from "@effect/vitest"
import { Deferred, Duration, Effect, Fiber, Stream } from "effect"
import { TestClock } from "effect/testing"
import { TurnLimiter, type TurnAllowance, withinTurnLimits } from "../src/TurnLimiter.ts"
import { other, owner } from "./fakes.ts"

const limits: TurnAllowance = { concurrent: 2, recent: { capacity: 3, refillPerHour: 60 } }

/** A turn as the Member sees it: "answered", or the reason it was refused. */
const turn = (
  limiter: TurnLimiter["Service"],
  memberId = owner.memberId,
  until: Effect.Effect<unknown> = Effect.void
) =>
  Stream.runCollect(
    withinTurnLimits(limiter, memberId, Stream.fromEffect(Effect.as(until, "answered")), (reason) => reason)
  )

describe("TurnLimiter", () => {
  it.effect("lets a Member run two at once, and another Member still runs", () =>
    Effect.gen(function* () {
      const limiter = yield* TurnLimiter.make(limits)
      const gate = yield* Deferred.make<undefined>()
      const started = [yield* Deferred.make<undefined>(), yield* Deferred.make<undefined>()] as const
      const held = (index: 0 | 1) =>
        turn(limiter, owner.memberId, Effect.andThen(Deferred.succeed(started[index], undefined), Deferred.await(gate)))
      const running = yield* Effect.forkChild(Effect.all([held(0), held(1)], { concurrency: 2 }))
      yield* Effect.all(started.map(Deferred.await))
      assert.deepStrictEqual(yield* turn(limiter), ["turnsRunning"])
      assert.deepStrictEqual(yield* turn(limiter, other.memberId), ["answered"])
      yield* Deferred.succeed(gate, undefined)
      assert.deepStrictEqual(yield* Fiber.join(running), [["answered"], ["answered"]])
      // Both ended, so their places are free again, and the refused one took none of the allowance.
      assert.deepStrictEqual(yield* turn(limiter), ["answered"])
    })
  )

  it.effect("frees the place of a turn that was interrupted", () =>
    Effect.gen(function* () {
      const limiter = yield* TurnLimiter.make({ ...limits, concurrent: 1 })
      const started = yield* Deferred.make<undefined>()
      const running = yield* Effect.forkChild(
        turn(limiter, owner.memberId, Effect.andThen(Deferred.succeed(started, undefined), Effect.never))
      )
      yield* Deferred.await(started)
      assert.deepStrictEqual(yield* turn(limiter), ["turnsRunning"])
      yield* Fiber.interrupt(running)
      assert.deepStrictEqual(yield* turn(limiter), ["answered"])
    })
  )

  it.effect("refuses a Member who asked too many lately, until the allowance refills", () =>
    Effect.gen(function* () {
      const limiter = yield* TurnLimiter.make(limits)
      for (let asked = 0; asked < 3; asked++) {
        assert.deepStrictEqual(yield* turn(limiter), ["answered"])
      }
      assert.deepStrictEqual(yield* turn(limiter), ["turnsLimited"])
      assert.deepStrictEqual(yield* turn(limiter, other.memberId), ["answered"])
      // 60 an hour is one a minute.
      yield* TestClock.adjust(Duration.seconds(30))
      assert.deepStrictEqual(yield* turn(limiter), ["turnsLimited"])
      yield* TestClock.adjust(Duration.seconds(30))
      assert.deepStrictEqual(yield* turn(limiter), ["answered"])
    })
  )
})
