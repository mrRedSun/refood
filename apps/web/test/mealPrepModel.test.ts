import { IsoDate, MealPrepRevisionId, MondayDate, PrepEvent } from "@refood/domain"
import { DateTime, Option } from "effect"
import { describe, expect, it } from "vitest"
import { ahead, cookingNow, extended, ringing } from "../src/features/mealPrep/model/clocks.ts"
import { encodeDevice, restoreDevice } from "../src/features/mealPrep/model/device.ts"
import {
  advancing,
  begun,
  followReducer,
  previousStep,
  shown,
  type Following
} from "../src/features/mealPrep/model/following.ts"
import {
  finishWith,
  placeIn,
  putAway,
  storeRows,
  togglePlaced,
  type Placed
} from "../src/features/mealPrep/model/storing.ts"
import { standingOf, weekBand } from "../src/features/mealPrep/model/weekBand.ts"
import { clock, mealPrep, prepId, prepSummary, prepView, sunday } from "./mealPrepFixtures.ts"
import { weekView } from "./planFixtures.ts"

const noon = Date.parse("2027-01-03T12:00:00Z")
const minute = 60_000
const { StepDone, TimerSet, TimerStarted } = PrepEvent.cases

describe("what is ahead", () => {
  it("counts the steps and putting away when nothing has started", () => {
    // 10 + 5, the soup until 55, then 5 to blend it and 15 to store.
    expect(ahead(mealPrep(), noon).minutesLeft).toBe(75)
  })

  it("puts a step that waits for a timer after it", () => {
    const at = ahead(mealPrep({ progress: { done: [0, 1], timers: [clock(1, 2400, noon + 30 * minute)] } }), noon)
    expect(
      at.coming.map((entry) => [entry._tag === "Step" ? entry.step.title : entry.cooking.timer.name, entry.inMinutes])
    ).toEqual([
      ["Soup", 30],
      ["Blend the soup", 30]
    ])
    expect(at.minutesLeft).toBe(50)
  })
})

describe("ringing", () => {
  const ended = cookingNow(mealPrep({ progress: { done: [], timers: [clock(1, 2400, noon)] } }), noon)
  it("rings once, and again after more time", () => {
    const first = ringing(ended, new Set(), noon)
    expect(first.rung.map(({ step }) => step)).toEqual([1])
    expect(ringing(ended, first.heard, noon).rung).toEqual([])
    const longer = cookingNow(mealPrep({ progress: { done: [], timers: [clock(1, 2400, noon + 5 * minute)] } }), noon)
    expect(ringing(longer, first.heard, noon).heard.size).toBe(0)
  })

  it("adds minutes to what is left", () => {
    expect(extended({ leftMs: 30_500 }, 1)).toBe(91)
    expect(extended({ leftMs: 0 }, -1)).toBe(0)
  })
})

describe("following a MealPrep", () => {
  const opened = followReducer<string>({ _tag: "None" }, { _tag: "Opened", id: prepId })
  const cooking = followReducer(opened, { _tag: "Told", view: prepView() })
  const did = (state: Following<string>, event: PrepEvent, now: number) =>
    followReducer(state, { _tag: "Did", event, now })
  const showing = (state: Following<string>) => {
    if (state._tag !== "Cooking") throw new Error("nothing is cooked")
    return shown(state)
  }

  it("shows what the cook did before the server has heard of it", () => {
    const after = did(cooking, StepDone.make({ step: 0 }), noon)
    expect(showing(after).nextStep).toEqual(Option.some(1))
    expect(begun(showing(after))).toBe(true)
    expect(previousStep(showing(after))).toEqual(Option.some(0))
  })

  it("starts the step's timer when the step is done, once", () => {
    const view = prepView({ progress: { done: [0], timers: [] } })
    expect(advancing(view, 1)).toEqual([TimerStarted.make({ step: 1 }), StepDone.make({ step: 1 })])
    const back = prepView({ progress: { done: [0], timers: [clock(1, 2400, noon)] } })
    expect(advancing(back, 1)).toEqual([StepDone.make({ step: 1 })])
  })

  it("corrects a timer the server heard of late", () => {
    const started = did(cooking, TimerStarted.make({ step: 1 }), noon)
    const now = noon + 10 * minute
    const saved = followReducer(started, {
      _tag: "Saved",
      progress: { done: [], timers: [clock(1, 2400, now + 40 * minute)] },
      now
    })
    expect(saved._tag === "Cooking" ? saved.pending : []).toEqual([
      { event: TimerSet.make({ step: 1, secondsLeft: 1800 }), at: now }
    ])
  })

  it("leaves a timer alone that the server heard of at once", () => {
    const started = did(cooking, TimerStarted.make({ step: 1 }), noon)
    const progress = { done: [], timers: [clock(1, 2400, noon + 40 * minute)] }
    const saved = followReducer(started, { _tag: "Saved", progress, now: noon + 500 })
    expect(saved._tag === "Cooking" ? saved.pending : undefined).toEqual([])
  })

  it("forgets what was done at steps that were written anew, and what is over", () => {
    const after = did(cooking, StepDone.make({ step: 0 }), noon)
    const revisionId = MealPrepRevisionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0dae02")
    const anew = followReducer(after, { _tag: "Told", view: prepView({ revisionId }) })
    expect(showing(anew).nextStep).toEqual(Option.some(0))
    const archivedAt = Option.some(DateTime.makeUnsafe(noon))
    expect(followReducer(after, { _tag: "Told", view: prepView({ archivedAt }) })).toEqual({ _tag: "None" })
  })

  it("keeps the screen when a refresh fails, and says so when there is none yet", () => {
    expect(followReducer(cooking, { _tag: "NotTold", error: "offline" })).toBe(cooking)
    expect(followReducer(opened, { _tag: "NotTold", error: "offline" })).toEqual({
      _tag: "Failed",
      id: prepId,
      error: "offline"
    })
  })
})

describe("putting food away", () => {
  const view = prepView()
  const rows = (placed: readonly Placed[] = []) => storeRows(view, placed, sunday)
  const [soup, cutlets] = rows()
  if (soup === undefined || cutlets === undefined) throw new Error("the fixture makes two foods")

  it("freezes what would spoil before its meal, and warns when the cook keeps it in the fridge", () => {
    expect([soup.place, soup.keepsUntil, soup.tooLateFor.length]).toEqual(["freezer", "2027-04-03", 0])
    const [moved] = rows(placeIn([], soup, "fridge"))
    expect(moved?.place).toBe("fridge")
    expect(moved?.keepsUntil).toBe("2027-01-06")
    expect(moved?.tooLateFor.map(({ date }) => date)).toEqual(["2027-01-08"])
    expect(moved?.elsewhere).toEqual(["freezer"])
  })

  it("finishes only the ticked dishes", () => {
    const placed = togglePlaced([], cutlets)
    expect(putAway(rows(placed))).toEqual({ done: [1], left: ["Lentil soup"] })
    expect(finishWith(view.mealPrep.revisionId, rows(placed))).toEqual({
      revisionId: view.mealPrep.revisionId,
      dishes: [{ dish: 1, places: [{ food: 0, place: "fridge" }] }],
      end: true
    })
    const [, ticked] = rows(placed)
    expect(ticked === undefined ? undefined : togglePlaced(placed, ticked)).toEqual([])
  })

  it("leaves out a dish that was finished before", () => {
    const finished = [{ dish: 1, cookedOn: sunday, stored: [] }]
    expect(storeRows(prepView({ finished }), [], sunday).map(({ dishName }) => dishName)).toEqual(["Lentil soup"])
  })
})

describe("what stays on the device", () => {
  const device = {
    id: prepId,
    revisionId: mealPrep().revisionId,
    touchedAt: noon,
    timers: {},
    placed: [{ dish: 0, food: 0, place: "freezer" as const }]
  }
  it("comes back after a reload, until it was left alone for hours", () => {
    expect(restoreDevice(encodeDevice(device), noon + minute)).toEqual(Option.some(device))
    expect(restoreDevice(encodeDevice(device), noon + 7 * 60 * minute)).toEqual(Option.none())
    expect(restoreDevice("{}", noon)).toEqual(Option.none())
  })
})

describe("the Plan's week", () => {
  const empty = weekView(MondayDate.make("2027-01-04"))
  const planned = weekView(MondayDate.make("2027-01-04"), { planned: true })
  const [dinner] = planned.slots
  if (dinner === undefined) throw new Error("the fixture plans a dish")
  const three = { ...planned, slots: [1, 2, 3].map(() => dinner) }

  it("offers cooking ahead for three meals that are still to cook", () => {
    expect(weekBand(three, [], sunday)).toEqual({ _tag: "Offer", meals: 3 })
    expect(weekBand(planned, [], sunday)._tag).toBe("Nothing")
    expect(weekBand(three, [], IsoDate.make("2027-01-05"))._tag).toBe("Nothing")
  })

  it("shows the MealPreps cooked in the week", () => {
    const inWeek = prepSummary({ cookOn: IsoDate.make("2027-01-05") })
    expect(weekBand(empty, [prepSummary(), inWeek], sunday)).toEqual({ _tag: "Preps", preps: [inWeek] })
  })

  it("says how far one is", () => {
    expect(standingOf(prepSummary())).toEqual({ _tag: "Planned" })
    expect(standingOf(prepSummary({ progress: { done: [0, 1], timers: [] } }))).toEqual({ _tag: "Underway", step: 3 })
    expect(standingOf(prepSummary({ progress: { done: [0, 1, 2, 3], timers: [] } }))).toEqual({ _tag: "Cooked" })
    const ended = prepSummary({
      archivedAt: Option.some(DateTime.makeUnsafe(noon)),
      finished: [{ dish: 1, cookedOn: sunday, stored: [] }]
    })
    expect(standingOf(ended)).toEqual({ _tag: "Ended", left: ["Lentil soup"] })
  })
})
