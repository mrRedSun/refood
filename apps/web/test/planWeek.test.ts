import { MondayDate } from "@refood/domain"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { dayOfWeek, hourOf, isToday, standingOf, weekOf } from "../src/features/plan/model/week.ts"

// 02:00 UTC on Monday 2027-01-04: 04:00 that Monday in Kyiv, but still Sunday evening in New York.
const instant = new Date("2027-01-04T02:00:00Z")
const monday = Schema.decodeUnknownSync(MondayDate)
const thisWeek = monday("2027-01-04")
const lastWeek = monday("2026-12-28")
const zones = ["America/New_York", "UTC", "Europe/Kyiv", "Pacific/Kiritimati", "Pacific/Pago_Pago"]

// Node reads `TZ` again whenever it is set, and each test file runs in a process of its own.
const device = process.env["TZ"]
const onDevice = (zone: string) => {
  process.env["TZ"] = zone
}
afterEach(() => {
  if (device === undefined) delete process.env["TZ"]
  else process.env["TZ"] = device
})

describe("the Plan's week and day follow the Household's calendar, not the device's", () => {
  it.each(zones)("is in the week of 2027-01-04 on a device in %s", (zone) => {
    onDevice(zone)
    expect(weekOf(instant)).toBe("2027-01-04")
  })

  it.each(zones)("calls the Monday today and the Sunday before past on a device in %s", (zone) => {
    onDevice(zone)
    expect(isToday(thisWeek, 0, instant)).toBe(true)
    expect(standingOf(lastWeek, 6, instant)).toBe("past")
    expect(standingOf(thisWeek, 1, instant)).toBe("ahead")
  })

  it.each(zones)("picks the next dish by the hour in Kyiv on a device in %s", (zone) => {
    onDevice(zone)
    expect(hourOf(instant)).toBe(4)
  })

  it("starts the next week when the Household's Sunday ends, not the device's", () => {
    onDevice("America/New_York")
    expect(weekOf(new Date("2027-01-03T21:30:00Z"))).toBe("2026-12-28") // 23:30 Sunday in Kyiv
    expect(weekOf(new Date("2027-01-03T22:30:00Z"))).toBe("2027-01-04") // 00:30 Monday in Kyiv
  })

  it("gives each day of a week its own date, read in UTC", () => {
    onDevice("America/New_York")
    expect(dayOfWeek(thisWeek, 6).getUTCDate()).toBe(10)
  })
})
