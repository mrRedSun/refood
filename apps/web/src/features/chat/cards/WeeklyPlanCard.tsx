import type { ToolCard } from "@refood/domain"
import { cx, dishTone } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { dayName, days, shortDayName, weekdayRange, weekRange } from "../../plan/format.ts"
import { isToday } from "../../plan/model/week.ts"
import { CardLink, CardSection, Nothing } from "./Section.tsx"
import { weekRows, weekTable, type Dish } from "./weekCard.ts"

type Card = Extract<ToolCard, { readonly _tag: "WeeklyPlan" }>

const tones = ["bg-dish-1", "bg-dish-2", "bg-dish-3", "bg-dish-4", "bg-dish-5", "bg-dish-6"] as const
// A grid needs as many rows as a day has places, so that a meal lines up across the week.
const spans = ["@2xl:row-span-1", "@2xl:row-span-2", "@2xl:row-span-3", "@2xl:row-span-4", "@2xl:row-span-5"] as const

/** A planned dish, in the colour of its name. It opens its Recipe. */
const DishBlock = ({ dish, meal }: { readonly dish: Dish; readonly meal: string }) => (
  <Link
    to="/recipes/$recipeId"
    params={{ recipeId: dish.recipeId }}
    className={cx(
      "flex min-h-13 min-w-0 flex-1 flex-col justify-center rounded-md px-3 py-1.5 text-on-photo @2xl:justify-start @2xl:px-2 @2xl:py-2",
      tones[dishTone(dish.title)] ?? tones[0]
    )}
  >
    <span className="text-caption opacity-90">{meal}</span>
    <span className="line-clamp-4 text-callout font-semibold break-words hyphens-auto @2xl:text-footnote">
      {dish.title}
    </span>
  </Link>
)

/**
 * The week as a small board: a column a day where there is room, else a row a day. Today is marked,
 * and an empty place stays quiet. A day's head opens the plan.
 */
export const WeeklyPlanCard = ({ card }: { readonly card: Card }) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.week
  const table = weekTable(card.slots)
  const week = card.weekStart
  const now = new Date()
  const rows =
    table.dishes === 0 ? [] : weekRows(table.days, Option.fromUndefinedOr(days.find((day) => isToday(week, day, now))))
  /** The days stacked rows leave out, which a board of columns still shows. */
  const folded = new Set(
    rows.flatMap((row) => (row._tag === "Quiet" ? days.filter((day) => day >= row.from && day <= row.to) : []))
  )
  const quiet = new Map(rows.flatMap((row) => (row._tag === "Quiet" ? [[row.from, row.to] as const] : [])))
  return (
    <CardSection
      title={words.title}
      summary={weekRange(locale, week)}
      action={<CardLink to="/plan" search={{ week }} label={words.open} />}
    >
      {table.dishes === 0 ? <Nothing text={words.empty} /> : null}
      <ol className="flex flex-col @2xl:grid @2xl:grid-cols-7 @2xl:gap-x-1.5 @2xl:gap-y-1.5">
        {(table.dishes === 0 ? [] : days).flatMap((day) => {
          const places = table.days[day] ?? []
          const today = isToday(week, day, now)
          const last = quiet.get(day)
          const row = (
            <li
              key={day}
              className={cx(
                folded.has(day) && "@max-2xl:hidden",
                "flex min-w-0 items-start gap-3 border-t border-border py-1.5 @2xl:grid @2xl:grid-rows-subgrid @2xl:items-stretch @2xl:gap-y-1.5 @2xl:border-0 @2xl:py-0",
                spans[places.length] ?? spans[4]
              )}
            >
              <Link
                to="/plan"
                search={{ week }}
                aria-label={dayName(locale, week, day)}
                aria-current={today ? "date" : undefined}
                className="flex min-h-13 w-16 shrink-0 items-center @2xl:min-h-9 @2xl:w-auto"
              >
                <span
                  className={cx(
                    "rounded-md py-0.5 text-callout font-semibold first-letter:uppercase",
                    today ? "bg-primary px-2 text-on-primary" : "text-text"
                  )}
                >
                  {shortDayName(locale, week, day)}
                </span>
              </Link>
              {/* In a row the dishes stack beside the day; in a column each sits in its meal's line. */}
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 @2xl:contents">
                {places.map((place) => (
                  <div
                    key={place.meal}
                    className={cx("flex min-w-0 flex-col gap-1.5", place.dishes.length === 0 && "hidden @2xl:flex")}
                  >
                    {place.dishes.map((dish, index) => (
                      <DishBlock
                        key={`${dish.recipeId}-${String(index)}`}
                        dish={dish}
                        meal={t.plan.meals[place.meal]}
                      />
                    ))}
                    {place.dishes.length === 0 ? (
                      <span aria-hidden="true" className="min-h-13 flex-1 rounded-md bg-surface-muted/60" />
                    ) : null}
                  </div>
                ))}
                {places.every((place) => place.dishes.length === 0) ? (
                  <span className="flex min-h-13 items-center text-footnote text-text-muted @2xl:sr-only">
                    {words.noDish}
                  </span>
                ) : null}
              </div>
            </li>
          )
          if (last === undefined) return [row]
          return [
            <li key={`quiet-${String(day)}`} className="min-w-0 border-t border-border @2xl:hidden">
              <Link
                to="/plan"
                search={{ week }}
                className="flex min-h-11 items-center gap-3 text-footnote text-text-muted"
              >
                <span className="font-semibold first-letter:uppercase">{weekdayRange(locale, week, day, last)}</span>
                <span>{words.noDish}</span>
              </Link>
            </li>,
            row
          ]
        })}
      </ol>
    </CardSection>
  )
}
