import { PrepEvent, type PrepProgress } from "@refood/domain"
import { idle, start, type TimerState } from "@refood/ui"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { wholeSeconds } from "../src/features/cooking/model/session.ts"
import { cookingNow } from "../src/features/mealPrep/model/clocks.ts"
import { passingBy, startsLater, startsTimer } from "../src/features/mealPrep/model/following.ts"
import { changesOf, shownEntry, type TimerEntry } from "../src/features/timers/model.ts"
import { syrnykyContent } from "./kitchen.ts"
import { clock, mealPrep, prepView } from "./mealPrepFixtures.ts"

const noon = Date.parse("2027-01-03T12:00:00Z")
const entry = (id: string, state: TimerState = start(idle(60_000), 0)): TimerEntry => ({
  id,
  name: id,
  place: undefined,
  atEnd: undefined,
  mark: undefined,
  state,
  leftMs: 60_000,
  wholeMs: 60_000
})

describe("the timer on the large tile", () => {
  const entries = [entry("soup"), entry("rice")]

  it("is the one asked for, or the first one left once that is gone", () => {
    expect(Option.map(shownEntry(entries, Option.some("rice")), ({ id }) => id)).toEqual(Option.some("rice"))
    expect(Option.map(shownEntry(entries, Option.some("gone")), ({ id }) => id)).toEqual(Option.some("soup"))
  })

  it("is none when nothing was opened or nothing is left", () => {
    expect(shownEntry(entries, Option.none())).toEqual(Option.none())
    expect(shownEntry([], Option.some("soup"))).toEqual(Option.none())
  })

  it("takes a minute away only while there is one", () => {
    expect(changesOf("running")).toEqual([-1, 5])
    expect(changesOf("ended")).toEqual([1, 5])
  })
})

describe("the timer of a MealPrep's step", () => {
  const at = (progress: PrepProgress) => prepView({ progress })
  const standing = { ...clock(1, 2400, noon), state: { _tag: "Paused" as const, secondsLeft: 2400 } }

  it("starts with its step, and later once the step is done without it", () => {
    expect(startsTimer(at({ done: [0], timers: [] }), 1)).toBe(true)
    expect(startsLater(at({ done: [0], timers: [] }), 1)).toBe(false)
    expect(passingBy(1)).toEqual([PrepEvent.cases.StepDone.make({ step: 1 })])
    expect(startsTimer(at({ done: [0, 1], timers: [] }), 1)).toBe(false)
    expect(startsLater(at({ done: [0, 1], timers: [] }), 1)).toBe(true)
  })

  it("can be started from its step after a reset, and not while it counts", () => {
    expect(startsLater(at({ done: [0, 1], timers: [standing] }), 1)).toBe(true)
    expect(startsLater(at({ done: [0, 1], timers: [clock(1, 2400, noon)] }), 1)).toBe(false)
    expect(startsLater(at({ done: [0], timers: [] }), 0)).toBe(false)
  })

  it("was not started after a reset, and is paused when it was given more than its length", () => {
    const state = (timer: PrepProgress["timers"][number]) =>
      cookingNow(mealPrep({ progress: { done: [], timers: [timer] } }), noon)[0]?.state._tag
    expect(state(standing)).toBe("Idle")
    expect(state({ ...standing, seconds: 2700, state: { _tag: "Paused", secondsLeft: 2700 } })).toBe("Paused")
  })
})

it("knows how long a timer of a Recipe's step takes in full", () => {
  const [, fry] = syrnykyContent.steps
  if (fry === undefined) throw new Error("The syrnyky are fried in their second step.")
  expect(wholeSeconds(fry, 1, "1:0")).toEqual(Option.some(300))
  expect(wholeSeconds(fry, 1, "1:1")).toEqual(Option.none())
})
