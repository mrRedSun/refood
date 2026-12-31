import { Servings } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { sessionReducer, startSession } from "../src/features/cooking/model/session.ts"
import { encodeSession, hasProgress, restoreSession, sessionLifetimeMs } from "../src/features/cooking/model/stored.ts"
import { recipeIds } from "./kitchen.ts"

const saved = 1_000_000
const two = Servings.make(2)
const revisionId = recipeIds.second

const timer = (endsAt: number) => ({ _tag: "Running" as const, durationMs: 300_000, endsAt })

const session = sessionReducer(
  sessionReducer(sessionReducer(startSession(3, two), { _tag: "WentTo", step: 2 }), {
    _tag: "Checked",
    ingredient: 1,
    on: true
  }),
  { _tag: "TimerChanged", id: "1:0", step: 1, state: timer(saved + 300_000) }
)

const restore = (text: string, now: number, stepCount = 3) => restoreSession(text, { revisionId, stepCount, now })

describe("the CookingSession kept across a reload", () => {
  const text = encodeSession(session, revisionId, saved)

  it("comes back as it was while its timer runs", () => {
    expect(restore(text, saved + 60_000)).toEqual(Option.some(session))
  })

  it("comes back with a timer that ran out marked as finished then", () => {
    const back = Option.getOrThrow(restore(text, saved + 900_000))
    expect(back.timers["1:0"]?.finishedAt).toEqual(Option.some(saved + 300_000))
  })

  it("is taken up within its lifetime after the last timer, and not later", () => {
    const limit = saved + 300_000 + sessionLifetimeMs
    expect(Option.isSome(restore(text, limit))).toBe(true)
    expect(restore(text, limit + 1)).toEqual(Option.none())
  })

  it("is not taken up for another revision, or when it cannot be read", () => {
    expect(restoreSession(text, { revisionId: recipeIds.first, stepCount: 3, now: saved })).toEqual(Option.none())
    for (const bad of ["", "{", "null", '{"format":2}', text.replace('"servings":2', '"servings":0')]) {
      expect(restore(bad, saved)).toEqual(Option.none())
    }
  })

  it("stays inside a method that has fewer steps", () => {
    expect(Option.getOrThrow(restore(text, saved, 1))).toMatchObject({ step: 0, timers: {} })
  })

  it("keeps nothing of a session as it began", () => {
    expect(hasProgress(startSession(3, two), two)).toBe(false)
    expect(hasProgress(startSession(3, two), Servings.make(4))).toBe(true)
  })
})
