// @vitest-environment happy-dom
// What the browser tells the server of its timers: each change once, the last one last, again after a
// failure, and which ends the page rang for itself.
import { SignInRequired, type TimerEnd, type TimerReport } from "@refood/domain"
import { DateTime, Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import {
  ringingAt,
  toBrowserTimer,
  worthSaying,
  type HeldTimer,
  type Place
} from "../src/features/timerReports/model/places.ts"
import { reportMemory } from "../src/features/timerReports/remembered.ts"
import { startReporter } from "../src/features/timerReports/reporter.ts"
import { createTimerStore } from "../src/features/timerReports/store.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, runOver } from "./harness.tsx"
import { prepId } from "./mealPrepFixtures.ts"

const noon = Date.parse("2027-01-03T12:00:00Z")
const minute = 60_000
const timer = (key: string, endsAt: number): HeldTimer => ({ key, endsAt, cue: "Drain", dish: "Pasta", path: "/plan" })
const own = (...timers: readonly HeldTimer[]): Place => ({ _tag: "Own", timers, rings: true })

const stops: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
  vi.setSystemTime(noon)
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

/** A page over a server that answers as `report` says. */
const page = (report: WebApiShape["reportTimers"] = () => Effect.void, store = createTimerStore()) => {
  const reports: TimerReport[] = []
  const rang: TimerEnd[] = []
  const api = fakeApi({
    reportTimers: (said) =>
      Effect.suspend(() => {
        reports.push(said)
        return report(said)
      }),
    timerRang: (end) =>
      Effect.sync(() => {
        rang.push(end)
      })
  })
  const run = runOver(api)
  const stop = startReporter({ store, memory: reportMemory(marta.id), run })
  stops.push(stop)
  return {
    store,
    rang,
    stop,
    reports,
    /** The keys of each report so far. */
    said: () => reports.map(({ timers }) => timers.map(({ key }) => key))
  }
}
/** Time goes on in small steps, each with room for the calls it lets through. */
const pass = async (ms = 0) => {
  const steps = 20
  for (let step = 0; step < steps; step++) {
    await vi.advanceTimersByTimeAsync(ms / steps)
    await new Promise((resolve) => setImmediate(resolve))
  }
}
const see = (visibility: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility)
  document.dispatchEvent(new Event("visibilitychange"))
}

describe("what the server is told of timers", () => {
  it("is each change once, and nothing while no timer ran", async () => {
    const { store, said, reports } = page()
    store.put("cooking", own())
    await pass()
    expect(said()).toEqual([])
    store.put("cooking", own(timer("a", noon + minute)))
    store.put("cooking", own(timer("a", noon + minute)))
    await pass()
    expect(said()).toEqual([["a"]])
    expect(reports[0]).toMatchObject({ source: "cooking", revision: noon, timers: [{ cue: "Drain", dish: "Pasta" }] })
    store.put("cooking", own())
    await pass()
    expect(said()).toEqual([["a"], []])
    expect(reports[1]?.revision).toBe(noon + 1)
  })

  it("is not taken back by the timer just ending, but is by putting it away", async () => {
    const { store, said } = page()
    const ended = timer("a", noon + minute)
    store.put("cooking", own(ended))
    await pass(minute + 1000)
    store.put("cooking", own(ended, timer("b", noon + 5 * minute)))
    await pass()
    store.put("cooking", own(timer("b", noon + 5 * minute)))
    await pass()
    expect(said()).toEqual([["a"], ["a", "b"], ["b"]])
  })

  it("is the newest word, when the timer changed while an older one was on its way", async () => {
    const { store, said } = page(() => Effect.sleep("2 seconds"))
    store.put("cooking", own(timer("a", noon + minute)))
    store.put("cooking", own(timer("b", noon + minute)))
    store.put("cooking", own(timer("c", noon + minute)))
    await pass(10_000)
    expect(said()).toEqual([["a"], ["c"]])
  })

  it("comes again after a failure, by itself and when the connection is back", async () => {
    let reachable = false
    const { store, said } = page(() =>
      reachable ? Effect.void : Effect.fail(new ApiUnavailable({ cause: "offline" }))
    )
    store.put("cooking", own(timer("a", noon + minute)))
    await pass(10_500)
    expect(said()).toHaveLength(2)
    reachable = true
    window.dispatchEvent(new Event("online"))
    await pass()
    expect(said()).toHaveLength(3)
    await pass(minute)
    expect(said()).toHaveLength(3)
  })

  it("ends with the session", async () => {
    const { store, said } = page(() => Effect.fail(new SignInRequired()))
    store.put("cooking", own(timer("a", noon + minute)))
    await pass(minute)
    store.put("cooking", own())
    await pass(minute)
    expect(said()).toHaveLength(1)
  })

  it("is taken back by a page opened later, where an earlier one left a timer", async () => {
    const first = page(() => Effect.fail(new ApiUnavailable({ cause: "the answer was lost" })))
    first.store.put("cooking", own(timer("a", noon + minute)))
    await pass()
    first.stop()
    const second = page()
    second.store.put("cooking", own())
    second.store.put("prep", own())
    await pass()
    expect(second.reports.map(({ source, timers }) => [source, timers])).toEqual([["cooking", []]])
    expect(second.reports[0]?.revision).toBeGreaterThan(first.reports.at(-1)?.revision ?? 0)
  })
})

describe("what rang on this page", () => {
  it("is said once at the end, while the page is on screen", async () => {
    const { store, rang } = page()
    store.put("cooking", own(timer("a", noon + minute)))
    store.put("meal-prep", { _tag: "Shared", mealPrepId: prepId, endsAt: [noon + 2 * minute] })
    await pass(minute - 10)
    expect(rang).toEqual([])
    await pass(20)
    expect(rang).toMatchObject([{ _tag: "Browser", source: "cooking", key: "a" }])
    await pass(minute)
    expect(rang.slice(1)).toMatchObject([{ _tag: "MealPrep", mealPrepId: prepId }])
    await pass(minute)
    expect(rang).toHaveLength(2)
  })

  it("leaves out a hidden page, one shown too late, a silent place and a timer that was moved", async () => {
    const { store, rang } = page()
    see("hidden")
    store.put("cooking", own(timer("a", noon + minute)))
    await pass(minute + 5000)
    see("visible")
    store.put("finishing-1", { _tag: "Own", timers: [timer("b", noon + 2 * minute)], rings: false })
    store.put("cooking", own(timer("c", noon + 2 * minute)))
    store.put("cooking", own(timer("c", noon + 9 * minute)))
    await pass(2 * minute)
    expect(rang).toEqual([])
  })
})

describe("timers as they are sent", () => {
  it("are the ones that end first, without those long over", () => {
    const many = Array.from({ length: 50 }, (_, index) => timer(String(index), noon + (50 - index) * minute))
    const said = worthSaying([...many, timer("over", noon - 6 * minute)], noon)
    expect(said).toHaveLength(40)
    expect(said[0]?.key).toBe("49")
  })

  it("fit what the server takes, whatever a Recipe says", () => {
    const sent = toBrowserTimer({ ...timer("a", noon), cue: "я".repeat(900), path: "//elsewhere.test" })
    expect(sent.cue.length).toBeLessThanOrEqual(400)
    expect(sent.path).toBe("/")
    expect(DateTime.toEpochMillis(sent.endsAt)).toBe(noon)
  })

  it("ring only where the page makes a sound", () => {
    const silent: Place = { _tag: "Own", timers: [timer("a", noon)], rings: false }
    expect(ringingAt(new Map([["finishing-1", silent]]))).toEqual([])
  })
})
