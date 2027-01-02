import { assert, describe, it } from "@effect/vitest"
import { AgentEvent, ChatCardId, ChatMessageId, ChatThreadId } from "@refood/domain"
import { Deferred, Duration, Effect, Exit, Fiber, Layer, Option, Queue, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { type RunningTurn, RunningTurns } from "../src/RunningTurns.ts"
import { TurnLimiter, withinTurnLimits } from "../src/TurnLimiter.ts"
import { other, owner } from "./fakes.ts"

const { Done, Failed, Stopped, TextDelta } = AgentEvent.cases
const text = (words: string) => TextDelta.make({ text: words })
const done = Done.make({})
const stopped = Stopped.make({})

const ids = {
  thread: ChatThreadId.make("0c5b2f0e-0000-4000-8000-000000000001"),
  second: ChatThreadId.make("0c5b2f0e-0000-4000-8000-000000000002"),
  message: ChatMessageId.make("0c5b2f0e-0000-4000-8000-000000000011"),
  later: ChatMessageId.make("0c5b2f0e-0000-4000-8000-000000000012"),
  card: ChatCardId.make("0c5b2f0e-0000-4000-8000-000000000021")
}

const asked: RunningTurn = {
  threadId: ids.thread,
  memberId: owner.memberId,
  messageId: ids.message,
  message: "What is for dinner?",
  photos: []
}

/** Events a test hands over one by one. */
const spoken = Effect.map(Queue.unbounded<AgentEvent>(), (queue) => ({
  say: (event: AgentEvent) => Queue.offer(queue, event),
  events: Stream.fromQueue(queue).pipe(Stream.takeUntil((event) => event._tag === "Done" || event._tag === "Failed"))
}))

const following = (turns: RunningTurns["Service"], memberId = owner.memberId, threadId = ids.thread) =>
  Effect.map(turns.follow(threadId, memberId), (found) => Option.getOrThrow(found).events)

/** Reads a stream to its end in the background, and has read its first event when this returns. */
const reading = (events: Stream.Stream<AgentEvent>) =>
  Effect.gen(function* () {
    const begun = yield* Deferred.make<undefined>()
    const fiber = yield* Effect.forkChild(
      Stream.runCollect(Stream.tap(events, () => Deferred.succeed(begun, undefined))).pipe(
        Effect.map((all) => [...all])
      )
    )
    yield* Deferred.await(begun)
    return fiber
  })

const withTurns = <A, E>(
  test: (turns: RunningTurns["Service"]) => Effect.Effect<A, E, Scope.Scope>,
  limit = Duration.minutes(25)
) =>
  Effect.flatMap(Effect.service(RunningTurns), test).pipe(Effect.scoped, Effect.provide(RunningTurns.layerWith(limit)))

describe("RunningTurns", () => {
  it.effect("goes on without a follower, and frees the thread", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        yield* turns.start(asked, events)
        const reader = yield* Effect.forkChild(Stream.runDrain(yield* following(turns)))
        yield* say(text("Bor"))
        yield* Fiber.interrupt(reader)
        assert.strictEqual(yield* turns.count, 1)

        const later = yield* reading(yield* following(turns))
        yield* say(text("shch."))
        yield* say(done)
        assert.deepStrictEqual(yield* Fiber.join(later), [text("Bor"), text("shch."), done])
        assert.isTrue(Option.isNone(yield* turns.follow(ids.thread, owner.memberId)))
        assert.strictEqual(yield* turns.count, 0)
      })
    )
  )

  it.effect("gives each follower the same events, whenever it comes", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        yield* turns.start(asked, events)
        yield* say(text("0"))
        const readers = [yield* reading(yield* following(turns))]
        for (const word of ["1", "2", "3", "4"]) {
          yield* say(text(word))
          readers.push(yield* reading(yield* following(turns, other.memberId)))
        }
        yield* say(done)
        const whole = [text("0"), text("1"), text("2"), text("3"), text("4"), done]
        for (const reader of readers) assert.deepStrictEqual(yield* Fiber.join(reader), whole)
      })
    )
  )

  it.effect("makes one turn of a message sent twice, and refuses another message meanwhile", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        let runs = 0
        const counted = Stream.suspend(() => {
          runs += 1
          return events
        })
        const answers = yield* Effect.all([turns.start(asked, counted), turns.start(asked, counted)], {
          concurrency: "unbounded"
        })
        assert.deepStrictEqual(
          answers.map((answer) => answer._tag),
          ["Running", "Running"]
        )
        const second = { ...asked, messageId: ids.later }
        assert.strictEqual((yield* turns.start(second, counted))._tag, "Busy")
        assert.strictEqual((yield* turns.start({ ...second, threadId: ids.second }, Stream.make(done)))._tag, "Running")
        const reader = yield* Effect.forkChild(Stream.runDrain(yield* following(turns)))
        yield* say(done)
        yield* Fiber.join(reader)
        assert.strictEqual(runs, 1)
        // Whoever heard the end can send the next message at once.
        assert.strictEqual((yield* turns.start(second, Stream.make(done)))._tag, "Running")
      })
    )
  )

  it.effect("stops for its owner alone, for every follower, once what was said is kept", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        let kept = false
        const keeping = Effect.andThen(
          Effect.yieldNow,
          Effect.sync(() => {
            kept = true
          })
        )
        yield* turns.start(
          asked,
          Stream.concat(Stream.make(text("First")), Stream.never).pipe(Stream.ensuring(keeping))
        )
        const readers = [
          yield* reading(yield* following(turns)),
          yield* reading(yield* following(turns, other.memberId))
        ]
        yield* turns.stop(ids.thread, other.memberId)
        yield* turns.stop(ids.thread, owner.memberId, ids.later)
        assert.strictEqual(yield* turns.count, 1)
        assert.isFalse(kept)

        yield* turns.stop(ids.thread, owner.memberId, ids.message)
        assert.isTrue(kept)
        assert.strictEqual(yield* turns.count, 0)
        for (const reader of readers) assert.deepStrictEqual(yield* Fiber.join(reader), [text("First"), stopped])
        yield* turns.stop(ids.thread, owner.memberId)
      })
    )
  )

  it.effect("ends a turn that hangs at the time limit", () =>
    withTurns(
      (turns) =>
        Effect.gen(function* () {
          yield* turns.start(asked, Stream.concat(Stream.make(text("Hm")), Stream.never))
          const reader = yield* reading(yield* following(turns))
          yield* TestClock.adjust("1 minute")
          assert.deepStrictEqual(yield* Fiber.join(reader), [text("Hm"), Failed.make({ reason: "timedOut" })])
        }),
      Duration.minutes(1)
    )
  )

  it.effect("holds the Member's share of the model until the turn is over, however it ends", () =>
    withTurns(
      (turns) =>
        Effect.gen(function* () {
          const limiter = yield* TurnLimiter.make({ concurrent: 1, recent: { capacity: 100, refillPerHour: 1 } })
          const share = (events: Stream.Stream<AgentEvent>) =>
            withinTurnLimits(limiter, owner.memberId, events, (reason) => Failed.make({ reason }))
          const isFree = Effect.scoped(Effect.map(limiter.enter(owner.memberId), Option.isNone))
          const ends: readonly {
            readonly last: AgentEvent
            readonly end: (say: (event: AgentEvent) => Effect.Effect<unknown>) => Effect.Effect<unknown>
          }[] = [
            { last: done, end: (say) => say(done) },
            { last: Failed.make({ reason: "modelBusy" }), end: (say) => say(Failed.make({ reason: "modelBusy" })) },
            { last: stopped, end: () => turns.stop(ids.thread, owner.memberId) },
            { last: Failed.make({ reason: "timedOut" }), end: () => TestClock.adjust("1 minute") }
          ]
          for (const { end, last } of ends) {
            const { events, say } = yield* spoken
            yield* turns.start(asked, share(events))
            yield* say(text("So"))
            const left = yield* reading(yield* following(turns))
            yield* Fiber.interrupt(left)
            assert.isFalse(yield* isFree)
            // Free by the time a follower hears of the end.
            const reader = yield* reading(
              Stream.mapEffect(yield* following(turns), (event) =>
                event._tag === "TextDelta"
                  ? Effect.succeed(event)
                  : Effect.map(isFree, (free) => (free ? event : text("still taken")))
              )
            )
            yield* end(say)
            assert.deepStrictEqual((yield* Fiber.join(reader)).at(-1), last)
          }
        }),
      Duration.minutes(1)
    )
  )

  it.effect("turns a crash into a failure, and the thread takes the next message", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        yield* turns.start(asked, Stream.concat(Stream.take(events, 1), Stream.die(new Error("broken"))))
        const reader = yield* Effect.forkChild(Stream.runCollect(yield* following(turns)))
        yield* Effect.yieldNow
        yield* say(text("So"))
        assert.deepStrictEqual((yield* Fiber.join(reader)).at(-1)?._tag, "Failed")
        assert.strictEqual(yield* turns.count, 0)
      })
    )
  )

  it.effect("ends the following of Members who may no longer read, and the turn goes on", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        yield* turns.start(asked, events)
        yield* say(text("So"))
        const mine = yield* reading(yield* following(turns))
        const theirs = yield* reading(yield* following(turns, other.memberId))
        yield* turns.dismissOthers(ids.thread, owner.memberId)
        assert.deepStrictEqual(yield* Fiber.join(theirs), [text("So")])
        const again = yield* reading(yield* following(turns, other.memberId))
        yield* turns.endAccess(other.memberId)
        assert.deepStrictEqual(yield* Fiber.join(again), [text("So")])
        yield* say(done)
        assert.deepStrictEqual(yield* Fiber.join(mine), [text("So"), done])
      })
    )
  )

  it.effect("lets nobody in whose access ended between being let on and reading", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        yield* turns.start(asked, Stream.concat(Stream.make(text("So")), Stream.never))
        const theirs = yield* following(turns, other.memberId)
        yield* turns.dismissOthers(ids.thread, owner.memberId)
        assert.deepStrictEqual(yield* Stream.runCollect(theirs), [])
        const shared = yield* following(turns, other.memberId)
        assert.deepStrictEqual(yield* Stream.runCollect(Stream.take(shared, 1)), [text("So")])
      })
    )
  )

  it.effect("stops all of a Member's turns with one call, and nobody else's", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const hanging = Stream.concat(Stream.make(text("So")), Stream.never)
        yield* turns.start(asked, hanging)
        yield* turns.start({ ...asked, threadId: ids.second, memberId: other.memberId }, hanging)
        yield* turns.endAccess(owner.memberId)
        assert.isTrue(Option.isNone(yield* turns.follow(ids.thread, owner.memberId)))
        assert.isTrue(Option.isSome(yield* turns.follow(ids.second, other.memberId)))
      })
    )
  )

  it.effect("tells how each turn ended, and who was following it", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const heard = yield* Effect.forkChild(Stream.runCollect(Stream.take(turns.ended, 2)))
        yield* Effect.yieldNow
        const { events, say } = yield* spoken
        yield* turns.start(asked, events)
        yield* say(text("So"))
        const reader = yield* reading(yield* following(turns, other.memberId))
        yield* say(done)
        yield* Fiber.join(reader)
        const second = { ...asked, messageId: ids.later }
        yield* turns.start(second, Stream.never)
        yield* turns.stop(ids.thread, owner.memberId)
        assert.deepStrictEqual(
          [...(yield* Fiber.join(heard))],
          [
            { turn: asked, outcome: done, followers: new Set([other.memberId]) },
            { turn: second, outcome: stopped, followers: new Set() }
          ]
        )
      })
    )
  )

  it.effect("applies a tapped change to its end when nobody waits for it", () =>
    withTurns((turns) =>
      Effect.gen(function* () {
        const { events, say } = yield* spoken
        yield* turns.apply(Option.some(ids.card), owner.memberId, events)
        assert.isTrue((yield* turns.applying).has(ids.card))
        assert.strictEqual(yield* turns.count, 1)
        yield* turns.endAccess(owner.memberId)
        assert.isTrue((yield* turns.applying).has(ids.card))
        yield* say(done)
        while ((yield* turns.applying).has(ids.card)) yield* Effect.yieldNow
        assert.strictEqual(yield* turns.count, 0)
      })
    )
  )

  it.effect("lets a turn keep what was said when the process stops", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(RunningTurns.layer, scope)
      const turns = yield* Effect.provide(Effect.service(RunningTurns), context)
      const begun = yield* Deferred.make<undefined>()
      let kept = false
      const keeping = Effect.andThen(
        Effect.yieldNow,
        Effect.sync(() => {
          kept = true
        })
      )
      yield* turns.start(
        asked,
        Stream.concat(Stream.fromEffectDrain(Deferred.succeed(begun, undefined)), Stream.never).pipe(
          Stream.ensuring(keeping)
        )
      )
      yield* Deferred.await(begun)
      yield* Scope.close(scope, Exit.void)
      assert.isTrue(kept)
    })
  )
})
