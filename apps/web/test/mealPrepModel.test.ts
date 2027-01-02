import {
  IsoDate,
  MealPrepRevisionId,
  MondayDate,
  PositiveQuantity,
  PrepEvent,
  PrepStep,
  type Unit
} from "@refood/domain"
import { DateTime, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { ahead, cookingNow, extended, ringing, waitingFor } from "../src/features/mealPrep/model/clocks.ts"
import { encodeDevice, restoreDevice } from "../src/features/mealPrep/model/device.ts"
import {
  advancing,
  begun,
  followReducer,
  previousStep,
  shown,
  type Following
} from "../src/features/mealPrep/model/following.ts"
import { dishRows, mealDays, rhythm, standingOfView } from "../src/features/mealPrep/model/overview.ts"
import {
  finishWith,
  placeIn,
  putAway,
  storeRows,
  togglePlaced,
  type Placed
} from "../src/features/mealPrep/model/storing.ts"
import { resolveUse, sumAmounts } from "../src/features/mealPrep/model/uses.ts"
import { standingOf, weekBand } from "../src/features/mealPrep/model/weekBand.ts"
import {
  clock,
  friday,
  mealPrep,
  monday,
  prepId,
  prepSummary,
  prepView,
  sunday,
  wednesday
} from "./mealPrepFixtures.ts"
import { weekView } from "./planFixtures.ts"

const noon = Date.parse("2027-01-03T12:00:00Z")
const minute = 60_000
const { StepDone, TimerReset, TimerSet, TimerStarted, TimerStopped } = PrepEvent.cases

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

describe("a step that waits for a timer", () => {
  const waiting = (view: ReturnType<typeof shown>) => {
    const step = view.mealPrep.content.steps.find(({ waitsFor }) => (waitsFor ?? []).includes(1))
    if (step === undefined) throw new Error("no step waits for the soup")
    return Option.map(waitingFor(step, cookingNow(view.mealPrep, noon), noon), ({ timer }) => timer.name)
  }
  const told = prepView({ progress: { done: [0, 1], timers: [clock(1, 2400, noon + 30 * minute)] } })
  const after = (event: PrepEvent) => shown({ told, pending: [{ event, at: noon }] })

  it("waits no longer once the timer is cancelled, and the steps done stay done", () => {
    expect(waiting(told)).toEqual(Option.some("Soup"))
    const cancelled = after(TimerStopped.make({ step: 1 }))
    expect(waiting(cancelled)).toEqual(Option.none())
    expect(cancelled.mealPrep.progress.done).toEqual([0, 1])
    // The step at hand takes 15, then 5 to blend the soup and 15 to store.
    expect(ahead(cancelled.mealPrep, noon).minutesLeft).toBe(35)
  })

  it("waits for the whole time again once the timer is reset", () => {
    const reset = after(TimerReset.make({ step: 1 }))
    expect(waiting(reset)).toEqual(Option.some("Soup"))
    expect(ahead(reset.mealPrep, noon).minutesLeft).toBe(60)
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

  it("corrects nothing when the server hears late that a timer was reset or cancelled", () => {
    for (const event of [TimerReset.make({ step: 1 }), TimerStopped.make({ step: 1 })]) {
      const told = prepView({ progress: { done: [], timers: [clock(1, 2400, noon + 5 * minute)] } })
      const late = did(followReducer(cooking, { _tag: "Told", view: told }), event, noon)
      const { progress } = showing(late).mealPrep
      const saved = followReducer(late, { _tag: "Saved", progress, now: noon + 10 * minute })
      expect(saved._tag === "Cooking" ? saved.pending : undefined).toEqual([])
      expect(showing(saved).mealPrep.progress).toEqual(progress)
    }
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

describe("a MealPrep at a glance", () => {
  it("puts each dish on the days it is eaten, and marks what is frozen", () => {
    const rows = dishRows(prepView())
    expect(rows.map(({ name, meals }) => [name, meals.map(({ date, frozen }) => [date, frozen])])).toEqual([
      [
        "Lentil soup",
        [
          [wednesday.date, true],
          [friday.date, true]
        ]
      ],
      ["Cutlets", [[monday.date, false]]]
    ])
    expect(mealDays(rows)).toEqual(Option.some([monday.date, wednesday.date, friday.date]))
    expect(mealDays([])).toEqual(Option.none())
  })

  it("shares the time between the hands and what cooks by itself", () => {
    const { hands, marks, runs, storing } = rhythm(prepView())
    // 75 minutes: the soup cooks from 15 to 55, and the last 15 are for putting away.
    expect(hands[1]?.from).toBeCloseTo(10 / 75)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.from).toBeCloseTo(15 / 75)
    expect(runs[0]?.length).toBeCloseTo(40 / 75)
    expect(storing.from).toBeCloseTo(60 / 75)
    expect(marks.map(({ minutes }) => minutes)).toEqual([15, 30, 45, 60])
  })

  it("knows how far it is", () => {
    expect(standingOfView(prepView())).toEqual({ _tag: "Planned" })
    expect(standingOfView(prepView({ progress: { done: [0], timers: [] } }))).toEqual({ _tag: "Underway", step: 2 })
    expect(standingOfView(prepView({ progress: { done: [0, 1, 2, 3], timers: [] } }))).toEqual({ _tag: "Cooked" })
    expect(standingOfView(prepView({ archivedAt: Option.some(DateTime.makeUnsafe(noon)) }))).toEqual({
      _tag: "Ended",
      left: ["Lentil soup", "Cutlets"]
    })
  })
})

describe("how much of a food a step takes", () => {
  const amt = (quantity: number, unit: Unit = "g") => ({ quantity: PositiveQuantity.make(quantity), unit })
  const step = Schema.decodeUnknownSync(PrepStep)

  it("adds up amounts by unit in order of appearance, including mixed units", () => {
    expect(sumAmounts([amt(0.1, "kg"), amt(0.2, "kg")])).toEqual([amt(0.3, "kg")])
    expect(sumAmounts([amt(60, "g"), amt(0.5, "piece"), amt(40, "g")])).toEqual([amt(100, "g"), amt(0.5, "piece")])
  })

  it("resolves regular foods with amounts, mixed units, and missing amounts", () => {
    const prep = step({
      title: "Prep",
      actions: [{ text: "Chop." }],
      minutes: 10,
      dishes: [0, 1],
      uses: [
        {
          food: "Onion",
          dishes: [
            { dish: 0, amount: amt(60, "g") },
            { dish: 1, amount: amt(0.5, "piece") }
          ]
        },
        { food: "Salt", dishes: [{ dish: 0 }, { dish: 1 }] },
        { food: "Pepper", dishes: [{ dish: 0, amount: amt(2, "g") }, { dish: 1 }] }
      ]
    })
    const [onion, salt, pepper] = prep.uses ?? []
    if (onion === undefined || salt === undefined || pepper === undefined) throw new Error("expected uses")
    expect(resolveUse([prep], 0, onion)).toEqual({
      total: { _tag: "Amounts", amounts: [amt(60, "g"), amt(0.5, "piece")], plusToTaste: false },
      dishes: [
        { dish: 0, amount: { _tag: "Amount", amount: amt(60, "g") } },
        { dish: 1, amount: { _tag: "Amount", amount: amt(0.5, "piece") } }
      ]
    })
    expect(resolveUse([prep], 0, salt)).toEqual({
      total: { _tag: "ToTaste" },
      dishes: [
        { dish: 0, amount: { _tag: "ToTaste" } },
        { dish: 1, amount: { _tag: "ToTaste" } }
      ]
    })
    expect(resolveUse([prep], 0, pepper)).toEqual({
      total: { _tag: "Amounts", amounts: [amt(2, "g")], plusToTaste: true },
      dishes: [
        { dish: 0, amount: { _tag: "Amount", amount: amt(2, "g") } },
        { dish: 1, amount: { _tag: "ToTaste" } }
      ]
    })
  })

  it("resolves fromStep uses with own amounts, split earlier steps, and multi-step chains", () => {
    const steps = [
      step({
        title: "Chop vegetables",
        actions: [{ text: "Chop onion." }],
        minutes: 10,
        dishes: [0, 1],
        uses: [
          {
            food: "Onion",
            dishes: [
              { dish: 0, amount: amt(60, "g") },
              { dish: 1, amount: amt(140, "g") }
            ]
          }
        ]
      }),
      step({
        title: "Sweat onions",
        actions: [{ text: "Sweat them." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [{ food: "Onion, finely chopped", fromStep: 0, dishes: [{ dish: 0 }, { dish: 1 }] }]
      }),
      step({
        title: "Simmer chili",
        actions: [{ text: "Add sweated onion." }],
        minutes: 5,
        dishes: [1],
        uses: [{ food: "Chopped onion", fromStep: 1, dishes: [{ dish: 1 }] }]
      })
    ]
    const [chopStep] = steps
    if (chopStep === undefined) throw new Error("missing first step")
    const explicitSteps = [
      chopStep,
      step({
        title: "Explicit amount",
        actions: [{ text: "Use explicit share." }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion", fromStep: 0, dishes: [{ dish: 0, amount: amt(45, "g") }] }]
      })
    ]
    const useAt = (list: readonly PrepStep[], stepIdx: number, useIdx = 0) => {
      const found = list[stepIdx]?.uses?.[useIdx]
      if (found === undefined) throw new Error(`missing use at step ${String(stepIdx)}`)
      return found
    }
    expect(resolveUse(steps, 1, useAt(steps, 1))).toEqual({
      total: { _tag: "Amounts", amounts: [amt(200, "g")], plusToTaste: false },
      dishes: [
        { dish: 0, amount: { _tag: "Amount", amount: amt(60, "g") } },
        { dish: 1, amount: { _tag: "Amount", amount: amt(140, "g") } }
      ]
    })
    expect(resolveUse(steps, 2, useAt(steps, 2))).toEqual({
      total: { _tag: "Amounts", amounts: [amt(140, "g")], plusToTaste: false },
      dishes: [{ dish: 1, amount: { _tag: "Amount", amount: amt(140, "g") } }]
    })
    expect(resolveUse(explicitSteps, 1, useAt(explicitSteps, 1))).toEqual({
      total: { _tag: "Amounts", amounts: [amt(45, "g")], plusToTaste: false },
      dishes: [{ dish: 0, amount: { _tag: "Amount", amount: amt(45, "g") } }]
    })
  })

  it("never presents an unsplit combined total as a dish's share, and handles sauces & cycles", () => {
    const steps = [
      step({
        title: "Prep onion",
        actions: [{ text: "Chop all onion." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [{ food: "Onion", dishes: [{ dish: 0, amount: amt(260, "g") }] }]
      }),
      step({
        title: "Chili",
        actions: [{ text: "Add onion." }],
        minutes: 5,
        dishes: [1],
        uses: [{ food: "Onion", fromStep: 0, dishes: [{ dish: 1 }] }]
      }),
      step({
        title: "Make sauce",
        actions: [{ text: "Blend the sauce." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [{ food: "Tomatoes", dishes: [{ dish: 0, amount: amt(400, "g") }] }]
      }),
      step({
        title: "Dress pasta",
        actions: [{ text: "Add the sauce." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [
          { food: "Tomato sauce", fromStep: 2, dishes: [{ dish: 0 }] },
          { food: "Herb sauce", fromStep: 2, dishes: [{ dish: 0 }, { dish: 1 }] }
        ]
      })
    ]
    const useAt = (list: readonly PrepStep[], stepIdx: number, useIdx = 0) => {
      const found = list[stepIdx]?.uses?.[useIdx]
      if (found === undefined) throw new Error(`missing use at step ${String(stepIdx)}`)
      return found
    }
    expect(resolveUse(steps, 1, useAt(steps, 1))).toEqual({
      total: { _tag: "InAll", amounts: [amt(260, "g")] },
      dishes: [{ dish: 1, amount: { _tag: "ItsShare" } }]
    })
    expect(resolveUse(steps, 3, useAt(steps, 3, 0))).toEqual({
      total: { _tag: "AllOfIt" },
      dishes: [{ dish: 0, amount: { _tag: "AllOfIt" } }]
    })
    expect(resolveUse(steps, 3, useAt(steps, 3, 1))).toEqual({
      total: { _tag: "AllOfIt" },
      dishes: [
        { dish: 0, amount: { _tag: "ItsShare" } },
        { dish: 1, amount: { _tag: "ItsShare" } }
      ]
    })

    // Guard against cyclic fromStep chains in legacy/corrupt data.
    const cyclic = [
      step({
        title: "A",
        actions: [{ text: "A" }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion", fromStep: 1, dishes: [{ dish: 0 }] }]
      }),
      step({
        title: "B",
        actions: [{ text: "B" }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion", fromStep: 0, dishes: [{ dish: 0 }] }]
      })
    ]
    expect(resolveUse(cyclic, 0, useAt(cyclic, 0))).toEqual({
      total: { _tag: "AllOfIt" },
      dishes: [{ dish: 0, amount: { _tag: "AllOfIt" } }]
    })
  })
})
