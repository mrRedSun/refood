import { assert, describe, it } from "@effect/vitest"
import { DateTime, Option, Schema } from "effect"
import {
  AppPath,
  dueAt,
  MealPrepContent,
  MealPrepId,
  newPrepEnds,
  PrepProgress,
  prepWordsAt,
  TimerEnd,
  timerEndKey,
  TimerReport,
  timerWords
} from "../src/index.ts"

const at = (iso: string) => DateTime.makeUnsafe(iso)
const progress = (timers: readonly unknown[]) => Schema.decodeUnknownSync(PrepProgress)({ done: [], timers })
const running = (step: number, endsAt: string) => ({ step, seconds: 60, state: { _tag: "Running", endsAt } })
const paused = (step: number) => ({ step, seconds: 60, state: { _tag: "Paused", secondsLeft: 30 } })

describe("a browser's timer", () => {
  const sentAt = at("2027-01-02T12:00:00Z")
  const now = at("2027-01-02T15:30:00Z")

  it("ends as long after the server's now as the browser says is left", () => {
    assert.deepStrictEqual(dueAt({ endsAt: at("2027-01-02T12:01:30Z") }, sentAt, now), at("2027-01-02T15:31:30Z"))
  })

  it("has no end to tell of when it is over, or longer than any timer", () => {
    assert.isUndefined(dueAt({ endsAt: sentAt }, sentAt, now))
    assert.isUndefined(dueAt({ endsAt: at("2027-01-02T11:59:59Z") }, sentAt, now))
    assert.isUndefined(dueAt({ endsAt: at("2027-01-04T12:00:01Z") }, sentAt, now))
  })

  it("is refused with a path to another site, or too many at once", () => {
    const isPath = Schema.is(AppPath)
    for (const path of ["/", "/plan?finish=1", "/recipes/1/cook?servings=2"]) assert.isTrue(isPath(path), path)
    for (const path of [
      "",
      "plan",
      "//elsewhere.example",
      "/\\elsewhere.example",
      "https://elsewhere.example",
      "/a\nb"
    ]) {
      assert.isFalse(isPath(path), path)
    }
    const decoded = (count: number) =>
      Schema.decodeUnknownOption(TimerReport)({
        source: "cooking",
        revision: 1,
        sentAt: 0,
        timers: Array.from({ length: count }, (_, key) => ({
          key: String(key),
          endsAt: 1000,
          cue: "",
          dish: "",
          path: "/"
        }))
      })
    assert.isTrue(Option.isSome(decoded(40)))
    assert.isTrue(Option.isNone(decoded(41)))
  })

  it("has its words clipped to what a report takes", () => {
    const words = timerWords("🍲".repeat(500), "Борщ")
    assert.isAtMost(words.cue.length, 400)
    assert.isTrue(words.cue.endsWith("🍲…"))
    assert.strictEqual(words.dish, "Борщ")
  })
})

describe("a MealPrep's timers", () => {
  it("have a new end when started, resumed or moved, and none when paused or untouched", () => {
    const before = progress([running(0, "2027-01-02T12:00:00Z"), running(1, "2027-01-02T12:05:00Z"), paused(2)])
    const after = progress([
      running(0, "2027-01-02T12:00:00Z"),
      paused(1),
      running(2, "2027-01-02T12:10:00Z"),
      running(3, "2027-01-02T12:20:00Z")
    ])
    assert.deepStrictEqual(newPrepEnds(before, after), [at("2027-01-02T12:10:00Z"), at("2027-01-02T12:20:00Z")])
    assert.deepStrictEqual(newPrepEnds(after, after), [])
  })

  it("say what to do now, or what was cooking, for each dish, and only those that end then", () => {
    const keeps = [{ place: "fridge", days: 3 }]
    const dish = (name: string) => ({
      recipeId: null,
      name,
      foods: [{ name, unit: "piece", meals: [], extra: 1, keeps }]
    })
    const step = (dishes: readonly number[], timer?: unknown) => ({
      title: "Step",
      actions: [{ text: "Do it." }],
      minutes: 1,
      dishes,
      ...(timer === undefined ? {} : { timer })
    })
    const content = Schema.decodeUnknownSync(MealPrepContent)({
      title: "Sunday",
      equipment: [],
      storingMinutes: 5,
      dishes: [dish("Soup"), dish("Cutlets")],
      steps: [
        step([0, 1], { name: "Oven", seconds: 60, atEnd: "Take both out" }),
        step([0], { name: "Soup pot", seconds: 60 }),
        step([1], { name: "Later", seconds: 60 }),
        step([1])
      ]
    })
    const then = "2027-01-02T12:00:00Z"
    const now = progress([running(0, then), running(1, then), running(2, "2027-01-02T12:00:01Z")])
    assert.deepStrictEqual(prepWordsAt(content, now, at(then)), [
      { step: 0, words: { cue: "Take both out", dish: "Soup, Cutlets" } },
      { step: 1, words: { cue: "Soup pot", dish: "Soup" } }
    ])
    assert.deepStrictEqual(prepWordsAt(content, progress([paused(0)]), at(then)), [])
  })

  it("and a browser's own each have one name for one end", () => {
    const endsAt = at("2027-01-02T12:00:00Z")
    const keys = [
      TimerEnd.cases.Browser.make({ source: "cooking", key: "0:0", endsAt }),
      TimerEnd.cases.Browser.make({ source: "cooking", key: "0:0", endsAt: DateTime.add(endsAt, { minutes: 1 }) }),
      TimerEnd.cases.Browser.make({ source: "recipe-a", key: "0:0", endsAt }),
      TimerEnd.cases.MealPrep.make({ mealPrepId: MealPrepId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a90"), endsAt })
    ].map(timerEndKey)
    assert.strictEqual(new Set(keys).size, 4)
  })
})
