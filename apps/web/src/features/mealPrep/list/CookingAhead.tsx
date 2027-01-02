// The Plan's "Cooking ahead": the session to cook now or next as a card, and the others as rows.
import { addDays, type IsoDate, type Locale } from "@refood/domain"
import { Button, ChevronRight, CookingPot, cx, Icon } from "@refood/ui"
import { Link, useNavigate } from "@tanstack/react-router"
import { Fragment } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { MealPrepStrings } from "../../../i18n/mealPrep.ts"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { dayInSentence, dayOfMonth, weekdayShort } from "../format.ts"
import { type CookingAhead as Ahead, mapMeals, type Session, weekMap } from "../model/cookingAhead.ts"
import { cookPrepPath, mealPrepPath, storePrepPath } from "../paths.ts"

/** "Today", "Tomorrow" or the day in a sentence, for a session's top line. */
export const sessionDay = (words: MealPrepStrings, locale: Locale, date: IsoDate, today: IsoDate): string =>
  date === today ? words.today : date === addDays(today, 1) ? words.tomorrow : dayInSentence(locale, date)

/** The short names of the days a session feeds, in the week's order. */
const fedDays = (locale: Locale, weekStart: IsoDate, days: readonly number[]): string =>
  days.map((day) => weekdayShort(locale, addDays(weekStart, day))).join(", ")

/** Seven small marks, Monday to Sunday, the days a session feeds filled and outlined. */
/** "· part 2 of 2", kept on one line so that no line starts with the dot. */
export const Part = ({ part }: { readonly part: Session["part"] }) => {
  const { t } = useI18n()
  if (part === undefined) return null
  return <span className="whitespace-nowrap">{` · ${t.mealPrep.part(part.number, part.of)}`}</span>
}

const DayMarks = ({ session, weekStart }: { readonly session: Session; readonly weekStart: IsoDate }) => {
  const { t, locale } = useI18n()
  const fed = new Set(session.days)
  return (
    <span
      role="img"
      aria-label={
        session.days.length === 0 ? t.mealPrep.noDays : t.mealPrep.forDays(fedDays(locale, weekStart, session.days))
      }
      className="flex gap-1"
    >
      {[0, 1, 2, 3, 4, 5, 6].map((day) => (
        <span
          key={day}
          aria-hidden="true"
          className={cx(
            "flex size-7 items-center justify-center rounded-tag border text-caption font-semibold tabular-nums",
            fed.has(day) ? "border-accent bg-accent text-on-accent" : "border-border text-text-muted"
          )}
        >
          {weekdayShort(locale, addDays(weekStart, day)).slice(0, 2)}
        </span>
      ))}
    </span>
  )
}

/** Where the main button leads, and what it says, for how far a session has come. */
const useNextAction = () => {
  const words = useI18n().t.mealPrep
  const navigate = useNavigate()
  return ({ prep, standing }: Session): { readonly label: string; readonly go: () => void } => {
    const params = { mealPrepId: prep.id }
    switch (standing._tag) {
      case "Planned":
      case "Ended":
        return { label: words.start, go: () => void navigate({ to: cookPrepPath, params }) }
      case "Underway":
        return { label: words.resume(standing.step), go: () => void navigate({ to: cookPrepPath, params }) }
      case "Cooked":
        return { label: words.putAway, go: () => void navigate({ to: storePrepPath, params }) }
    }
  }
}

/** The session to cook now or next: day and part, title, the days it feeds, progress, one button. */
const NextCard = ({
  session,
  weekStart,
  today
}: {
  readonly session: Session
  readonly weekStart: IsoDate
  readonly today: IsoDate
}) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const action = useNextAction()(session)
  const { prep, standing, part } = session
  const day = sessionDay(words, locale, prep.cookOn, today)
  return (
    <article className="flex min-w-0 flex-1 flex-col gap-3 rounded-tall border border-border bg-surface p-4 shadow-card">
      <div className="flex items-baseline justify-between gap-3 text-footnote text-text-muted">
        <span className="first-letter:uppercase">
          {day}
          <Part part={part} />
        </span>
        {standing._tag === "Underway" ? (
          <span className="tabular-nums">{words.stepOf(standing.step, prep.steps)}</span>
        ) : null}
      </div>
      <Link to={mealPrepPath} params={{ mealPrepId: prep.id }} className="line-clamp-2 text-title text-text">
        {prep.title}
      </Link>
      <div className="flex flex-col gap-1.5">
        <span className="text-footnote text-text-muted">{words.feedsDays(prep.dishes.length)}</span>
        <DayMarks session={session} weekStart={weekStart} />
      </div>
      {standing._tag === "Underway" ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={prep.steps}
          aria-valuenow={prep.stepsDone}
          aria-label={words.stepOf(standing.step, prep.steps)}
          className="h-1.5 overflow-hidden rounded-tag bg-surface-muted"
        >
          <div
            className="h-full rounded-tag bg-accent"
            style={{ width: `${String((prep.stepsDone / Math.max(1, prep.steps)) * 100)}%` }}
          />
        </div>
      ) : null}
      <Button icon={CookingPot} fullWidth onClick={action.go}>
        {action.label}
      </Button>
    </article>
  )
}

/** A session as one row: its day's tile, its title and what it feeds. The whole row opens it. */
const SessionRow = ({ session, weekStart }: { readonly session: Session; readonly weekStart: IsoDate }) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const minutes = useMinutesText()
  const { prep, part } = session
  const days = session.days.length === 0 ? words.noDays : words.forDays(fedDays(locale, weekStart, session.days))
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        to={mealPrepPath}
        params={{ mealPrepId: prep.id }}
        className="flex min-h-16 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-muted"
      >
        <span className="flex w-11 shrink-0 flex-col items-center justify-center rounded-control bg-surface-muted py-1 tabular-nums">
          <span className="text-caption text-text-muted first-letter:uppercase">
            {weekdayShort(locale, prep.cookOn)}
          </span>
          <span className="text-callout font-semibold text-text">{dayOfMonth(locale, prep.cookOn)}</span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="line-clamp-2 text-callout font-semibold text-text">
            {prep.title}
            <Part part={part} />
          </span>
          <span className="line-clamp-2 text-footnote text-text-muted">
            {`${words.dishes(prep.dishes.length)}, ${minutes(prep.totalMinutes)} · ${days}`}
          </span>
        </span>
        <Icon icon={ChevronRight} size={20} className="shrink-0 self-center text-text-muted" />
      </Link>
    </li>
  )
}

/** The sessions that are over, folded into one row until asked for. */
const Finished = ({ sessions, weekStart }: { readonly sessions: readonly Session[]; readonly weekStart: IsoDate }) => {
  const words = useI18n().t.mealPrep
  return sessions.length === 0 ? null : (
    <li>
      <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3 text-footnote text-text-muted">
          {words.finishedCount(sessions.length)}
          <Icon icon={ChevronRight} size={16} className="transition-transform group-open:rotate-90" />
        </summary>
        <ul>
          {sessions.map((session) => (
            <SessionRow key={session.prep.id} session={session} weekStart={weekStart} />
          ))}
        </ul>
      </details>
    </li>
  )
}

/** `wide` is the desktop's Plan, where the card and the rows stand side by side. */
export const CookingAheadSection = ({
  ahead,
  weekStart,
  today,
  wide
}: {
  readonly ahead: Ahead
  readonly weekStart: IsoDate
  readonly today: IsoDate
  readonly wide: boolean
}) => {
  const words = useI18n().t.mealPrep
  const count = words.aheadCount(ahead.underway, ahead.toGo)
  const rest = ahead.others.length + ahead.finished.length
  return (
    <section aria-label={words.ahead} className={cx("flex flex-col gap-3", wide ? "px-5 py-3" : "px-4 py-4")}>
      <h2 className="flex items-baseline justify-between gap-3">
        <span className="text-headline text-text">{words.ahead}</span>
        {count === "" ? null : <span className="text-footnote text-text-muted tabular-nums">{count}</span>}
      </h2>
      <div className={cx("flex gap-3", wide ? "flex-row items-stretch" : "flex-col")}>
        {ahead.next === undefined ? null : <NextCard session={ahead.next} weekStart={weekStart} today={today} />}
        {rest === 0 ? null : (
          <ul className="min-w-0 flex-1 overflow-hidden rounded-tall border border-border bg-surface shadow-card">
            {ahead.others.map((session) => (
              <SessionRow key={session.prep.id} session={session} weekStart={weekStart} />
            ))}
            <Finished sessions={ahead.finished} weekStart={weekStart} />
          </ul>
        )}
      </div>
    </section>
  )
}

/** A colour for each session by its number, from the theme's dish tones; the number tells them apart too. */
const tones = ["bg-dish-1", "bg-dish-2", "bg-dish-3", "bg-dish-4", "bg-dish-5", "bg-dish-6"] as const
const toneOf = (index: number): string => tones[index % tones.length] ?? tones[0]

/**
 * A row for each session: its number, title and day, then a cell a day with a mark for each time of
 * day, filled for the meals it feeds. A screen reader hears a sentence per session instead.
 */
export const WeekMap = ({
  sessions,
  weekStart
}: {
  readonly sessions: readonly Session[]
  readonly weekStart: IsoDate
}) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const rows = weekMap(sessions, weekStart)
  const days = [0, 1, 2, 3, 4, 5, 6].map((day) => addDays(weekStart, day))
  const spoken = (row: (typeof rows)[number], number: number) => {
    const fed = row.days.flatMap((meals, day) =>
      meals.length === 0
        ? []
        : [
            words.mapMeal(
              weekdayShort(locale, addDays(weekStart, day)),
              meals.map((meal) => t.plan.meals[meal].toLocaleLowerCase(locale)).join(", ")
            )
          ]
    )
    return words.mapSession(
      number,
      row.session.prep.title,
      dayInSentence(locale, row.session.prep.cookOn),
      fed.length === 0 ? words.mapNoMeals : fed.join("; ")
    )
  }
  return (
    <section aria-label={words.mapTitle} className="flex flex-col gap-2">
      <h2 className="text-headline text-text">{words.mapTitle}</h2>
      <ul className="sr-only">
        {rows.map((row, index) => (
          <li key={row.session.prep.id}>{spoken(row, index + 1)}</li>
        ))}
      </ul>
      <div
        aria-hidden="true"
        className="grid grid-cols-[minmax(0,1fr)_repeat(7,1.75rem)] items-center gap-x-1 gap-y-2 sm:grid-cols-[minmax(0,1fr)_repeat(7,2.25rem)]"
      >
        <span />
        {days.map((date) => (
          <span key={date} className="text-center text-caption text-text-muted first-letter:uppercase">
            {weekdayShort(locale, date).slice(0, 2)}
          </span>
        ))}
        {rows.map((row, index) => (
          <Fragment key={row.session.prep.id}>
            <span className="flex h-12 min-w-0 items-center gap-2">
              <span
                className={cx(
                  "flex size-6 shrink-0 items-center justify-center rounded-tag text-caption font-semibold text-on-photo tabular-nums",
                  toneOf(index)
                )}
              >
                {index + 1}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="line-clamp-2 text-footnote font-semibold text-text">{row.session.prep.title}</span>
                <span className="truncate text-caption text-text-muted">
                  {`${weekdayShort(locale, row.session.prep.cookOn)} ${dayOfMonth(locale, row.session.prep.cookOn)}`}
                </span>
              </span>
            </span>
            {row.days.map((meals, day) => (
              <span
                key={day}
                className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-control bg-surface-muted"
              >
                {mapMeals.map((meal) => (
                  <span
                    key={meal}
                    className={cx(
                      "h-1.5 w-4 rounded-tag",
                      // A fed meal is drawn in the text's own colour, which stands out in every theme.
                      meals.includes(meal) ? "bg-text" : "border border-border",
                      meal === "snack" && !meals.includes(meal) && "hidden"
                    )}
                  />
                ))}
              </span>
            ))}
          </Fragment>
        ))}
      </div>
    </section>
  )
}
