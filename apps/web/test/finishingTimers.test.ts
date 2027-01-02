import { Servings } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { sessionLifetimeMs } from "../src/features/cooking/model/kitchen.ts"
import type { SessionTimer } from "../src/features/cooking/model/session.ts"
import { encodeFinishing, restoreFinishing } from "../src/features/plan/finishingTimers.ts"
import { recipeIds } from "./kitchen.ts"

const saved = 1_000_000
const ends = saved + 300_000
const fry: SessionTimer = {
  id: "1:0",
  step: 1,
  state: { _tag: "Running", durationMs: 300_000, endsAt: ends },
  finishedAt: Option.none()
}
const rest: SessionTimer = {
  id: "0:0",
  step: 0,
  state: { _tag: "Paused", durationMs: 60_000, remainingMs: 20_000 },
  finishedAt: Option.none()
}
const text = encodeFinishing({ [fry.id]: fry, [rest.id]: rest }, recipeIds.second, saved)
const guide = { revisionId: recipeIds.second, stepCount: 2, servings: Servings.make(2), now: saved + 60_000 }

describe("the timers of a finishing guide kept across a reload", () => {
  it("come back as they were, for the servings on screen", () => {
    expect(restoreFinishing(text, guide)).toEqual(
      Option.some({ step: 0, stepCount: 2, servings: 2, checked: new Set(), timers: { "1:0": fry, "0:0": rest } })
    )
  })

  it("say when one ran out meanwhile, so that it does not ring now", () => {
    const back = Option.getOrThrow(restoreFinishing(text, { ...guide, now: ends + 5000 }))
    expect(back.timers["1:0"]?.finishedAt).toEqual(Option.some(ends))
    expect(back.timers["0:0"]?.finishedAt).toEqual(Option.none())
  })

  it("expire once the last one is long over", () => {
    const limit = ends + sessionLifetimeMs
    expect(Option.isSome(restoreFinishing(text, { ...guide, now: limit }))).toBe(true)
    expect(restoreFinishing(text, { ...guide, now: limit + 1 })).toEqual(Option.none())
  })

  it("are dropped for another revision, a step that is gone, and text that cannot be read", () => {
    expect(restoreFinishing(text, { ...guide, revisionId: recipeIds.first })).toEqual(Option.none())
    expect(Object.keys(Option.getOrThrow(restoreFinishing(text, { ...guide, stepCount: 1 })).timers)).toEqual(["0:0"])
    for (const bad of ["", "{", "null", text.replace('"format":1', '"format":9')]) {
      expect(restoreFinishing(bad, guide)).toEqual(Option.none())
    }
  })
})
