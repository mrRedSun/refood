import { Schema } from "effect"

const dateOf = (text: string): Date => new Date(`${text}T00:00:00Z`)

/** A calendar date with no time, such as 2026-12-28. It must be a real date: 2026-13-45 is refused. */
export const IsoDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter((text: string) => {
    const date = dateOf(text)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
  })
).pipe(Schema.brand("IsoDate"))
export type IsoDate = typeof IsoDate.Type

/** A calendar date that falls on a Monday, the day a WeeklyPlan starts. */
export const MondayDate = IsoDate.check(Schema.makeFilter((date: string) => dateOf(date).getUTCDay() === 1))
