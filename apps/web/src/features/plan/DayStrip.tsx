import { cx, useSpring } from "@refood/ui"
import { motion } from "motion/react"
import { useId } from "react"
import type { Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { dayName, days, weekdayName } from "./format.ts"
import { dayOfWeek } from "./model/week.ts"

/** The seven days of the week: today filled, the day being read marked, a dot where there are dishes. */
export const DayStrip = ({
  week,
  today,
  active,
  dishes,
  onPick
}: {
  readonly week: Week
  readonly today: number | undefined
  readonly active: number
  /** How many dishes each day holds. */
  readonly dishes: readonly number[]
  readonly onPick: (day: number) => void
}) => {
  const { t, locale } = useI18n()
  const mark = useId()
  const { reduced, transition } = useSpring("snappy")
  return (
    <nav aria-label={t.plan.dayStrip} className="grid grid-cols-7 gap-1">
      {days.map((day) => {
        const current = day === today
        const count = dishes[day] ?? 0
        return (
          <button
            key={day}
            type="button"
            aria-label={t.plan.stripDay(dayName(locale, week, day), count)}
            aria-current={current ? "date" : undefined}
            data-read={day === active ? "" : undefined}
            onClick={() => {
              onPick(day)
            }}
            className={cx(
              "relative flex h-14 cursor-pointer flex-col items-center justify-center rounded-control transition-transform active:scale-[0.95]",
              current ? "bg-primary text-on-primary" : day === active ? "text-on-selected" : "text-text-muted"
            )}
          >
            {day === active && !current ? (
              <motion.span
                {...(reduced ? {} : { layoutId: mark })}
                transition={transition}
                className="glass-rim absolute inset-0 rounded-control bg-selected shadow-card"
              />
            ) : null}
            <span aria-hidden="true" className="relative text-caption leading-tight first-letter:uppercase">
              {weekdayName(locale, week, day)}
            </span>
            <span aria-hidden="true" className="relative text-callout leading-tight font-semibold tabular-nums">
              {dayOfWeek(week, day).getUTCDate()}
            </span>
            <span
              aria-hidden="true"
              className={cx("relative mt-0.5 size-1.5 rounded-full", count > 0 && "bg-current")}
            />
          </button>
        )
      })}
    </nav>
  )
}
