import { hourAt, type IsoDate, mondayOf, MondayDate, todayAt } from "@refood/domain"
import { DateTime, Option, Schema } from "effect"
import type { Week } from "../../../api/planApi.ts"

// Weeks and days on the Household's calendar, which the chef counts by too (`Calendar.ts`), so the
// Plan shows the same today and the same week wherever the device is.

const decodeWeek = Schema.decodeUnknownOption(MondayDate)

const utc = (isoDate: string): Date => new Date(`${isoDate}T00:00:00Z`)
const isoOf = (date: Date): string => date.toISOString().slice(0, 10)

/** The Household's date at an instant. */
const householdToday = (now: Date): IsoDate => todayAt(DateTime.fromDateUnsafe(now))

/** A week taken from the URL, or none when it is not a real Monday. */
export const parseWeek = (value: unknown): Option.Option<Week> => decodeWeek(value)

/** The week the Household is in at `now`. */
export const weekOf = (now: Date): Week => Schema.decodeUnknownSync(MondayDate)(mondayOf(householdToday(now)))

/** The hour, 0 to 23, on the Household's clock at `now`. */
export const hourOf = (now: Date): number => hourAt(DateTime.fromDateUnsafe(now))

export const addWeeks = (week: Week, count: number): Week => {
  const day = utc(week)
  day.setUTCDate(day.getUTCDate() + count * 7)
  return Schema.decodeUnknownSync(MondayDate)(isoOf(day))
}

/** The date of day 0 (Monday) to 6 (Sunday) of a week, as midnight UTC: read it with UTC getters. */
export const dayOfWeek = (week: Week, day: number): Date => {
  const date = utc(week)
  date.setUTCDate(date.getUTCDate() + day)
  return date
}

/** Where a day of a week stands against the Household's date at `now`. */
export const standingOf = (week: Week, day: number, now: Date): "past" | "today" | "ahead" => {
  const date = isoOf(dayOfWeek(week, day))
  const today = householdToday(now)
  return date < today ? "past" : date === today ? "today" : "ahead"
}

/** Whether a day of a week is the Household's date at `now`. */
export const isToday = (week: Week, day: number, now: Date): boolean => standingOf(week, day, now) === "today"
