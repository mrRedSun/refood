import { assert, describe, it } from "@effect/vitest"
import { DateTime } from "effect"
import { searchSlot } from "../src/Slot.ts"

const at = (instant: string) => DateTime.toUtc(DateTime.makeUnsafe(instant))
const slot = { start: "2026-12-27T12:00:00+02:00", end: "2026-12-27T14:00:00+02:00" }
const moved = (start: string, end: string) => ({ start, end, moved: true })

describe("the slot searches ask about", () => {
  it("is the cart's own while it is ahead", () => {
    assert.deepStrictEqual(searchSlot(slot, at("2026-12-27T11:59:00+02:00")), { ...slot, moved: false })
  })

  it("is the same time of day later that day or the next, once the slot has passed", () => {
    assert.deepStrictEqual(
      searchSlot(slot, at("2026-12-31T09:00:00+02:00")),
      moved("2026-12-31T12:00:00+02:00", "2026-12-31T14:00:00+02:00")
    )
    assert.deepStrictEqual(
      searchSlot(slot, at("2026-12-31T18:00:00+02:00")),
      moved("2027-01-01T12:00:00+02:00", "2027-01-01T14:00:00+02:00")
    )
  })

  it("moves a slot that is running now", () => {
    for (const now of ["2026-12-27T12:00:00+02:00", "2026-12-27T13:00:00+02:00"]) {
      assert.deepStrictEqual(searchSlot(slot, at(now)), moved("2026-12-28T12:00:00+02:00", "2026-12-28T14:00:00+02:00"))
    }
  })

  it("counts days in Kyiv around midnight, whatever offset the slot is written with", () => {
    // 23:00 UTC is already the next day in Kyiv, where the slot is at 00:30.
    const night = { start: "2026-12-26T22:30:00Z", end: "2026-12-26T23:30:00Z" }
    assert.deepStrictEqual(
      searchSlot(night, at("2026-12-30T22:15:00Z")),
      moved("2026-12-31T00:30:00+02:00", "2026-12-31T01:30:00+02:00")
    )
    assert.deepStrictEqual(
      searchSlot(night, at("2026-12-30T22:45:00Z")),
      moved("2027-01-01T00:30:00+02:00", "2027-01-01T01:30:00+02:00")
    )
  })

  it("keeps the wall clock across a change of summer time, both ways", () => {
    assert.deepStrictEqual(
      searchSlot(
        { start: "2027-03-27T12:00:00+02:00", end: "2027-03-27T14:00:00+02:00" },
        at("2027-03-28T15:00:00+03:00")
      ),
      moved("2027-03-29T12:00:00+03:00", "2027-03-29T14:00:00+03:00")
    )
    assert.deepStrictEqual(
      searchSlot(
        { start: "2027-10-30T12:00:00+03:00", end: "2027-10-30T14:00:00+03:00" },
        at("2027-10-30T15:00:00+03:00")
      ),
      moved("2027-10-31T12:00:00+02:00", "2027-10-31T14:00:00+02:00")
    )
  })

  it("passes on a slot it cannot read", () => {
    for (const start of ["tomorrow", "2026-12-27T12:00:00"]) {
      const unreadable = { start, end: slot.end }
      assert.deepStrictEqual(searchSlot(unreadable, at("2026-12-31T09:00:00+02:00")), { ...unreadable, moved: false })
    }
  })
})
