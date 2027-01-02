import { assert, describe, it } from "@effect/vitest"
import { ChatThreadId, MemberId } from "@refood/domain"
import { Duration, Effect, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"
import { answerNotice } from "../../src/push/AnswerNotices.ts"
import { AnswersSeen } from "../../src/push/AnswersSeen.ts"

const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01")
const taras = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a02")
const thread = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01")
const other = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b02")
const limit = Duration.seconds(5)

describe("what a notification about an answer says", () => {
  it("is how it ended and the chat's title, in the browser's language", () => {
    const titled = { id: thread, title: Option.some("Борщ на суботу") }
    assert.deepStrictEqual(answerNotice("answered", titled)("uk"), {
      title: "Шеф відповів",
      body: "Борщ на суботу",
      path: `/chat?thread=${thread}`,
      tag: `chat-${thread}`
    })
    assert.strictEqual(answerNotice("failed", titled)("en").title, "The chef couldn’t answer")
  })

  it("is a sentence for a chat without a title, and fits a push however long the title is", () => {
    const untitled = { id: thread, title: Option.none() }
    assert.strictEqual(answerNotice("answered", untitled)("en").body, "Open the chat to read the answer.")
    assert.strictEqual(answerNotice("failed", untitled)("uk").body, "Відкрийте чат, щоб спитати ще раз.")
    const long = answerNotice("answered", { id: thread, title: Option.some("👩‍👩‍👧‍👦".repeat(120)) })("en")
    assert.isAtMost(Buffer.byteLength(JSON.stringify(long)), 1000)
    assert.isTrue(long.body.endsWith("👩‍👩‍👧‍👦…"))
  })
})

describe("an answer seen", () => {
  it.effect("is one that a page of the Member's own says it showed, while it is being asked about", () =>
    Effect.gen(function* () {
      const seen = yield* AnswersSeen
      // Before the answer ended, this says nothing about it.
      yield* seen.confirm(olena, thread)
      const mine = yield* Effect.forkChild(seen.within(olena, thread, limit))
      const elsewhere = yield* Effect.forkChild(seen.within(olena, other, limit))
      yield* TestClock.adjust("4 seconds")
      yield* seen.confirm(taras, thread)
      yield* seen.confirm(taras, other)
      yield* seen.confirm(olena, thread)
      yield* TestClock.adjust("1 second")
      assert.isTrue(yield* Fiber.join(mine))
      assert.isFalse(yield* Fiber.join(elsewhere))
    }).pipe(Effect.provide(AnswersSeen.layer))
  )
})
