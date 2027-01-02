import { assert, describe, it } from "@effect/vitest"
import { DateTime } from "effect"
import { hourAt, mondayOf, todayAt } from "../src/index.ts"

const at = (instant: string) => todayAt(DateTime.makeUnsafe(instant))

describe("todayAt", () => {
  it("is the date in Kyiv on both sides of its midnight, in winter", () => {
    assert.strictEqual(at("2026-12-31T21:30:00Z"), "2026-12-31") // 23:30 in Kyiv
    assert.strictEqual(at("2026-12-31T22:30:00Z"), "2027-01-01") // 00:30
  })

  it("is the date in Kyiv on both sides of its midnight, in summer", () => {
    assert.strictEqual(at("2027-07-14T20:30:00Z"), "2027-07-14") // 23:30 in Kyiv
    assert.strictEqual(at("2027-07-14T21:30:00Z"), "2027-07-15") // 00:30
  })

  it("starts the next week when Kyiv's Sunday night ends", () => {
    assert.strictEqual(mondayOf(at("2027-01-03T21:30:00Z")), "2026-12-28")
    assert.strictEqual(mondayOf(at("2027-01-03T22:30:00Z")), "2027-01-04")
  })
})

describe("hourAt", () => {
  it("is the hour in Kyiv, in winter and in summer", () => {
    assert.strictEqual(hourAt(DateTime.makeUnsafe("2027-01-04T02:00:00Z")), 4)
    assert.strictEqual(hourAt(DateTime.makeUnsafe("2027-07-14T21:30:00Z")), 0)
  })
})
