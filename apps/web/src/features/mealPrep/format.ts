import type { IsoDate, Locale } from "@refood/domain"

const midnight = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`)

/**
 * "Wed, 6 January", a day inside a sentence. The short weekday reads the same after any Ukrainian
 * preposition, and the month stands in the genitive, which all of them take.
 */
export const dayInSentence = (locale: Locale, date: IsoDate): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }).format(
    midnight(date)
  )

/** "Wed", the head of a day's column. */
export const weekdayShort = (locale: Locale, date: IsoDate): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(midnight(date))

export const dayOfMonth = (locale: Locale, date: IsoDate): string =>
  new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" }).format(midnight(date))
