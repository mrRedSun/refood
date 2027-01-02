import { addDays, dateInWords, type IsoDate, type Locale } from "@refood/domain"
import type { Week } from "../../api/planApi.ts"
import { dayOfWeek } from "./week.ts"

export const days = [0, 1, 2, 3, 4, 5, 6] as const

/** "Monday, 28 December" in the reader's language. */
export const dayName = (locale: Locale, week: Week, day: number): string => dateInWords(locale, addDays(week, day))

/** "Mon, 28 Dec", any date in short. */
export const shortDate = (locale: Locale, date: IsoDate): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  )

/** "28 Dec – 3 Jan". */
export const weekRange = (locale: Locale, week: Week): string =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).formatRange(
    dayOfWeek(week, 0),
    dayOfWeek(week, 6)
  )

/** "Mon 28", the head of a day's column. */
export const shortDayName = (locale: Locale, week: Week, day: number): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", timeZone: "UTC" }).format(dayOfWeek(week, day))

/** "Wed, Jan 6", a day named away from its week. */
export const shortDate = (locale: Locale, week: Week, day: number): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    dayOfWeek(week, day)
  )

/** "Mon – Wed", a run of days of one week. */
export const weekdayRange = (locale: Locale, week: Week, from: number, to: number): string => {
  const name = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" })
  return `${name.format(dayOfWeek(week, from))} – ${name.format(dayOfWeek(week, to))}`
}

/** "Mon", a day as the strip of days names it. */
export const weekdayName = (locale: Locale, week: Week, day: number): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(dayOfWeek(week, day))

/** "600 g · chicken", an amount beside its food, which reads the same in every language. */
export const amountOfFood = (amount: string, name: string): string => `${amount} · ${name}`
