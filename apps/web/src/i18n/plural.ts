import type { Locale } from "@refood/domain"

/**
 * The word forms a count can take. English uses `one` and `other`; Ukrainian also `few` and `many`,
 * and `other` for fractions: 1 учасник, 2 учасники, 5 учасників, 1,5 учасника.
 */
export interface PluralForms {
  readonly one: string
  readonly few?: string
  readonly many?: string
  readonly other: string
}

/** The form of `forms` that `count` takes in `locale`, by the locale's own plural rules. */
export const pluralForm = (locale: Locale, count: number, forms: PluralForms): string => {
  const rule = new Intl.PluralRules(locale).select(count)
  switch (rule) {
    case "one":
      return forms.one
    case "few":
      return forms.few ?? forms.other
    case "many":
      return forms.many ?? forms.other
    case "zero":
    case "two":
    case "other":
      return forms.other
  }
}

/** A count with its word, the number formatted for the locale: "2 members", "1,5 порції". */
export const countOf = (locale: Locale, count: number, forms: PluralForms): string =>
  `${new Intl.NumberFormat(locale).format(count)} ${pluralForm(locale, count, forms)}`

/** A calendar date as the locale writes it, such as "3 Jan 2027" or "3 січ. 2027 р.". */
export const formatDate = (locale: Locale, date: Date): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date)

/** A number as the locale writes it, with at most two decimals: 1.5 or "1,5". */
export const formatNumber = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)

/** An amount of hryvnias as the locale writes it. */
export const formatMoney = (locale: Locale, uah: number): string =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "UAH" }).format(uah)

export const formatTime = (locale: Locale, date: Date): string =>
  new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(date)

/** An hour of the day to cook by, such as "13:24" in either language. */
export const formatHour = (locale: Locale, date: Date): string =>
  new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)

/** Names in a row, as a sentence joins them: "Soup, Rice and Buckwheat". */
export const listOf = (locale: Locale, names: readonly string[]): string =>
  new Intl.ListFormat(locale === "en" ? "en-GB" : locale, { type: "conjunction" }).format(names)

export const formatDateTime = (locale: Locale, date: Date): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date)
