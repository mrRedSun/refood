import { IsoDate, MealPrepId } from "@refood/domain"
import { describe, expect, it } from "vitest"
import {
  cookingAhead,
  madeAheadBy,
  opensAtPreps,
  sessionsOf,
  weekMap
} from "../src/features/mealPrep/model/cookingAhead.ts"
import { mealPrep, monday, prepSummary, wednesday } from "./mealPrepFixtures.ts"

const week = IsoDate.make("2027-01-04")
const id = (last: string) => MealPrepId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0dac${last}`)
const base = mealPrep()
const titled = (title: string) => ({ ...base.content, title })

/** Two parts on Sunday, the second made later, and one on Wednesday that is under way. */
const preps = [
  prepSummary({
    id: id("03"),
    cookOn: IsoDate.make("2027-01-06"),
    content: titled("Wednesday"),
    progress: { ...base.progress, done: [0] }
  }),
  prepSummary({ id: id("02"), content: titled("Sunday, for the freezer") }),
  prepSummary({ id: id("01"), content: titled("Sunday, the soups") })
]

describe("cooking ahead", () => {
  it("orders the sessions by day, then as they were made, and numbers those of one day", () => {
    const sessions = sessionsOf(preps, week)
    expect(sessions.map(({ prep, part }) => [prep.title, part])).toEqual([
      ["Sunday, the soups", { number: 1, of: 2 }],
      ["Sunday, for the freezer", { number: 2, of: 2 }],
      ["Wednesday", undefined]
    ])
    // The fixture feeds Monday, Wednesday and Friday dinners.
    expect(sessions[0]?.days).toEqual([0, 2, 4])
  })

  it("puts the one under way first, and counts what is under way and to go", () => {
    const ahead = cookingAhead(sessionsOf(preps, week))
    expect(ahead.next?.prep.title).toBe("Wednesday")
    expect(ahead.others.map(({ prep }) => prep.title)).toEqual(["Sunday, the soups", "Sunday, for the freezer"])
    expect([ahead.underway, ahead.toGo]).toEqual([1, 2])
    expect(cookingAhead(sessionsOf(preps.slice(1), week)).next?.prep.title).toBe("Sunday, the soups")
  })

  it("names the session of each meal, and maps the meals each one feeds", () => {
    const sessions = sessionsOf(preps.slice(2), week)
    expect(madeAheadBy(sessions).get(monday.slotId)?.prep.title).toBe("Sunday, the soups")
    const [row] = weekMap(sessions, week)
    expect(row?.days[0]).toEqual(["dinner"])
    expect(row?.days[1]).toEqual([])
    expect(row?.days[2]).toEqual(["dinner"])
    expect(madeAheadBy(sessions).has(wednesday.slotId)).toBe(true)
  })

  it("opens the plan at them in the current week, while one is still to cook", () => {
    const view = { weekStart: week, slots: [] }
    const monday = IsoDate.make("2027-01-04")
    const cooked = { ...base.progress, done: base.content.steps.map((_, index) => index) }
    expect(opensAtPreps(view, preps, monday)).toBe(true)
    expect(opensAtPreps(view, preps, IsoDate.make("2027-01-11"))).toBe(false)
    expect(opensAtPreps(view, [], monday)).toBe(false)
    // Cooked and not put away yet is still something to do.
    expect(opensAtPreps(view, [prepSummary({ cookOn: monday, progress: cooked })], monday)).toBe(true)
  })
})
