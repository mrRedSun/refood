import { DateTime } from "effect"
import type { Locale } from "./Locale.ts"
import { IsoDate } from "./Dates.ts"

// Calendar arithmetic over plain dates, and the words for them. The chef is handed both, so that no
// model ever works out a date.

/** The zone every Household's days are counted in; a Household has none of its own. */
export const householdTimeZone = "Europe/Kyiv"

/** The date a Household is on at an instant. */
export const todayAt = (instant: DateTime.Utc): IsoDate =>
  IsoDate.make(DateTime.formatIsoDate(DateTime.setZoneNamedUnsafe(instant, householdTimeZone)))

/** The hour, 0 to 23, on a Household's clock at an instant. */
export const hourAt = (instant: DateTime.Utc): number =>
  DateTime.getPart(DateTime.setZoneNamedUnsafe(instant, householdTimeZone), "hour")

/** The date `days` after `date`, or before it when negative. */
export const addDays = (date: IsoDate, days: number): IsoDate => {
  const moved = new Date(`${date}T00:00:00Z`)
  moved.setUTCDate(moved.getUTCDate() + days)
  return IsoDate.make(moved.toISOString().slice(0, 10))
}

/** The Monday of the week that holds `date`. */
export const mondayOf = (date: IsoDate): IsoDate =>
  addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7))

/** "Saturday, January 2" in the reader's language. */
export const dateInWords = (locale: Locale, date: IsoDate): string =>
  new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`))
