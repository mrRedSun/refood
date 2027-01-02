import { assert, describe, it } from "@effect/vitest"
import { CookingTimerRepository, type EndedTimer } from "@refood/db"
import { clipText, MealPrepId, MemberId, PushAvailability, TimerEnd } from "@refood/domain"
import { DateTime, Duration, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"
import { type PushMessage, PushSender } from "../../src/push/PushSender.ts"
import { timerNotice, timerNoticesWith } from "../../src/push/TimerNotices.ts"
import { TimersRung } from "../../src/push/TimersRung.ts"
import { captureLogs } from "../support/TestApp.ts"

const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01")
const taras = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a02")
const prepId = MealPrepId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a90")

const ended = (key: string, dueSeconds: number): EndedTimer => ({
  memberId: olena,
  end: TimerEnd.cases.Browser.make({ source: "cooking", key, endsAt: DateTime.makeUnsafe(dueSeconds * 1000) }),
  dueAt: DateTime.makeUnsafe(dueSeconds * 1000),
  words: { cue: "Drain the pasta", dish: "Carbonara" },
  name: `cooking/${key}`,
  at: { _tag: "Page", path: "/recipes/1/cook?servings=2" }
})

describe("what a timer's notification says", () => {
  it("names the dish and what to do now, in the browser's language, and opens where it runs", () => {
    const notice = timerNotice(ended("1:0", 60))
    assert.deepStrictEqual(notice("en"), {
      title: "Carbonara: time is up",
      body: "Drain the pasta",
      path: "/recipes/1/cook?servings=2",
      tag: "timer-cooking/1:0"
    })
    assert.strictEqual(notice("uk").title, "Carbonara: час вийшов")
  })

  it("still says something without a dish or a cue, and opens a MealPrep's cooking", () => {
    const notice = timerNotice({
      words: { cue: "", dish: "" },
      name: "x",
      at: { _tag: "MealPrep", mealPrepId: prepId }
    })
    assert.deepStrictEqual([notice("en").title, notice("uk").title], ["Time is up", "Час вийшов"])
    assert.include(notice("uk").body, "Відкрийте refood")
    assert.strictEqual(notice("en").path, `/plan/meal-preps/${prepId}/cook`)
  })

  it("fits into one push, however long the Recipe's words are", () => {
    const long = "Дуже довга назва страви ".repeat(100)
    const words = { cue: long, dish: clipText(long, 200, { measure: "utf16", ellipsis: "…" }) }
    const notice = timerNotice({ ...ended("1:0", 60), words })("uk")
    assert.isBelow(new TextEncoder().encode(JSON.stringify(notice)).length, 2500)
  })
})

/** A repository that gives out each timer once it has settled, as the real one does. */
const setup = (
  timers: readonly EndedTimer[],
  {
    failFirst = false,
    off = false,
    send = () => Effect.void
  }: { readonly failFirst?: boolean; readonly off?: boolean; readonly send?: () => Effect.Effect<void> } = {}
) => {
  const waiting = new Set(timers)
  const sent: { readonly memberId: MemberId; readonly message: PushMessage; readonly at: number }[] = []
  const lines: string[] = []
  const looks = { count: 0 }
  const layer = timerNoticesWith(Duration.seconds(3)).pipe(
    Layer.provideMerge(TimersRung.layer),
    Layer.provide([
      Layer.succeed(CookingTimerRepository, {
        report: () => Effect.void,
        takeEnded: (settled) =>
          Effect.flatMap(DateTime.now, (now) => {
            looks.count += 1
            if (failFirst && looks.count === 1) return Effect.die(new Error("Борщ is in the query"))
            const due = [...waiting].filter(({ dueAt }) =>
              DateTime.isLessThanOrEqualTo(DateTime.addDuration(dueAt, settled), now)
            )
            for (const timer of due) waiting.delete(timer)
            return Effect.succeed(due)
          })
      }),
      Layer.succeed(PushSender, {
        availability: off
          ? PushAvailability.cases.Off.make({})
          : PushAvailability.cases.On.make({ publicKey: `B${"a".repeat(86)}` }),
        send: (memberId, message) =>
          Effect.flatMap(DateTime.now, (now) => {
            sent.push({ memberId, message, at: DateTime.toEpochMillis(now) / 1000 })
            return send()
          })
      })
    ]),
    Layer.provideMerge(captureLogs(lines))
  )
  return { layer, lines, looks, sent }
}

describe("telling of ended timers", () => {
  it.effect("sends each once, seconds after its end, and for no longer than it is worth telling", () => {
    const { layer, sent } = setup([ended("a", 60), ended("b", 90)])
    return Effect.gen(function* () {
      yield* TestClock.adjust("62 seconds")
      assert.deepStrictEqual(sent, [])
      yield* TestClock.adjust("1 second")
      assert.deepStrictEqual(
        sent.map(({ at, memberId }) => [at, memberId]),
        [[63, olena]]
      )
      assert.strictEqual(Duration.toSeconds(sent[0]?.message.keepFor ?? 0), 297)
      yield* TestClock.adjust("10 minutes")
      assert.strictEqual(sent.length, 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("leaves out the browsers of this Member that rang at this very end", () => {
    const { layer, sent } = setup([ended("a", 60), ended("b", 60)])
    return Effect.gen(function* () {
      const rung = yield* TimersRung
      yield* TestClock.adjust("61 seconds")
      yield* rung.confirm(olena, "tablet", ended("a", 60).end)
      yield* rung.confirm(olena, "old", ended("a", 30).end)
      yield* rung.confirm(taras, "his", ended("a", 60).end)
      yield* TestClock.adjust("3 seconds")
      assert.deepStrictEqual(
        sent.map(({ message }) => message.except),
        [["tablet"], []]
      )
      // It is forgotten after a while.
      yield* TestClock.adjust("2 minutes")
      yield* rung.confirm(olena, "desk", ended("b", 200).end)
      assert.deepStrictEqual(yield* rung.sessions(olena, ended("a", 60).end), [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("goes on while a push service hangs, and after the database failed, of which it logs no words", () => {
    const { layer, lines, sent } = setup([ended("a", 5), ended("b", 20)], {
      failFirst: true,
      send: () => Effect.sleep("10 seconds")
    })
    return Effect.gen(function* () {
      yield* TestClock.adjust("20 seconds")
      assert.strictEqual(sent.length, 1)
      // The first is still being sent.
      yield* TestClock.adjust("4 seconds")
      assert.strictEqual(sent.length, 2)
      yield* TestClock.adjust("12 seconds")
      assert.include(lines.join("\n"), "Looking for ended timers failed")
      assert.notInclude(lines.join("\n"), "Борщ")
    }).pipe(Effect.provide(layer))
  })

  it.effect("finishes sending what it took when the api stops", () => {
    const done: string[] = []
    const { layer, sent } = setup([ended("a", 5)], {
      send: () =>
        Effect.andThen(
          Effect.sleep("4 seconds"),
          Effect.sync(() => void done.push("sent"))
        )
    })
    return Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* Layer.buildWithScope(layer, scope)
      yield* TestClock.adjust("8 seconds")
      assert.strictEqual(sent.length, 1)
      const stopping = yield* Effect.forkChild(Scope.close(scope, Exit.void))
      yield* TestClock.adjust("4 seconds")
      yield* Fiber.join(stopping)
      assert.deepStrictEqual(done, ["sent"])
    })
  })

  it.effect("never looks without a key", () => {
    const { layer, looks } = setup([ended("a", 5)], { off: true })
    return Effect.gen(function* () {
      yield* TestClock.adjust("1 minute")
      assert.strictEqual(looks.count, 0)
    }).pipe(Effect.provide(layer))
  })
})
