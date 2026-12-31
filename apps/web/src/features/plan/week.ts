import { MondayDate } from "@refood/domain"
import { Option, Schema } from "effect"
import type { Week } from "../../api/planApi.ts"

const decodeWeek = Schema.decodeUnknownOption(MondayDate)

const utc = (isoDate: string): Date => new Date(`${isoDate}T00:00:00Z`)
const isoOf = (date: Date): string => date.toISOString().slice(0, 10)

/** A week taken from the URL, or none when it is not a real Monday. */
export const parseWeek = (value: unknown): Option.Option<Week> => decodeWeek(value)

/** The week holding `today`, by the device's own calendar. */
export const weekOf = (today: Date): Week => {
  const day = utc(
    `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  )
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  return Schema.decodeUnknownSync(MondayDate)(isoOf(day))
}

export const addWeeks = (week: Week, count: number): Week => {
  const day = utc(week)
  day.setUTCDate(day.getUTCDate() + count * 7)
  return Schema.decodeUnknownSync(MondayDate)(isoOf(day))
}

/** The date of day 0 (Monday) to 6 (Sunday) of a week. */
export const dayOfWeek = (week: Week, day: number): Date => {
  const date = utc(week)
  date.setUTCDate(date.getUTCDate() + day)
  return date
}

/** Whether a day of a week is `today` by the device's own calendar. */
export const isToday = (week: Week, day: number, today: Date): boolean => {
  const date = dayOfWeek(week, day)
  return (
    date.getUTCFullYear() === today.getFullYear() &&
    date.getUTCMonth() === today.getMonth() &&
    date.getUTCDate() === today.getDate()
  )
}
