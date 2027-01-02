// What a MealPrep makes, how its time is spent, and what it needs, before the cooking begins.
import { IsoDate, type MealPrepView, type PlanChange } from "@refood/domain"
import { Button, ChefHat, cx, Icon, Sheet, Snowflake, TextField, TriangleAlert } from "@refood/ui"
import { Option, Schema } from "effect"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { dayInSentence, dayOfMonth, weekdayShort } from "../format.ts"
import { dishRows, mealDays, rhythm, type DishRow, type Stretch } from "../model/overview.ts"
import { DishMark } from "../parts.tsx"
import { useAmount } from "../useAmount.ts"
import { useToday } from "../useToday.ts"
import type { Overview } from "./useOverview.ts"

/** How much of each food a dish makes; a food named like the dish is not named twice. */
const useMakes = () => {
  const amount = useAmount()
  return ({ foods, name }: DishRow): string =>
    foods.map((food) => (food.name === name ? amount(food.amount) : `${food.name} ${amount(food.amount)}`)).join(", ")
}

/** The dishes down, the days across: what is made, and when it is eaten. */
const DishTable = ({ rows, days }: { readonly rows: readonly DishRow[]; readonly days: readonly IsoDate[] }) => {
  const { t, locale } = useI18n()
  const makes = useMakes()
  return (
    <div
      role="table"
      aria-label={t.mealPrep.makes}
      className="grid"
      style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${String(days.length)}, minmax(3.5rem, 5rem))` }}
    >
      <div role="row" className="col-span-full grid grid-cols-subgrid items-end border-b border-border pb-2">
        <span role="columnheader" className="text-headline text-text">
          {t.mealPrep.makes}
        </span>
        {days.map((day) => (
          <span
            key={day}
            role="columnheader"
            className="text-center text-callout text-text-muted first-letter:uppercase"
          >
            {weekdayShort(locale, day)} {dayOfMonth(locale, day)}
          </span>
        ))}
      </div>
      {rows.map((row) => (
        <div
          key={row.dish}
          role="row"
          className="col-span-full grid grid-cols-subgrid items-center border-b border-border py-3.5"
        >
          <div role="rowheader" className="flex gap-4 pr-4">
            <DishMark dish={row.dish} name={row.name} size="lg" />
            <div className="min-w-0">
              <h3 className="text-headline text-text">{row.name}</h3>
              <p className="text-callout text-text">
                {makes(row)}
                {row.extra ? <span className="text-text-muted">, {t.mealPrep.extra.toLowerCase()}</span> : null}
              </p>
              {Option.match(row.differs, {
                onNone: () => null,
                onSome: (differs) => <p className="max-w-[56ch] text-callout text-text-muted">{differs}</p>
              })}
            </div>
          </div>
          {days.map((day) => (
            <span key={day} role="cell" className="flex flex-col items-center gap-0.5 text-callout text-text">
              {row.meals
                .filter(({ date }) => date === day)
                .map(({ frozen, meal }) => (
                  <span key={meal} className="flex flex-col items-center gap-0.5 text-center">
                    {frozen ? <Icon icon={Snowflake} size={18} className="text-accent" /> : null}
                    {t.plan.meals[meal]}
                    {frozen ? <span className="sr-only">, {t.mealPrep.places.freezer}</span> : null}
                  </span>
                ))}
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}

const DishList = ({ rows }: { readonly rows: readonly DishRow[] }) => {
  const { t, locale } = useI18n()
  const makes = useMakes()
  return (
    <section>
      <h2 className="pb-1 text-section text-text">{t.mealPrep.makes}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.dish} className="flex gap-4 border-b border-border py-4 last:border-b-0">
            <DishMark dish={row.dish} name={row.name} size="lg" />
            <div className="min-w-0 flex-1">
              <h3 className="text-headline text-text">{row.name}</h3>
              <p className="text-callout text-text">
                {makes(row)}
                {row.extra ? <span className="text-text-muted">, {t.mealPrep.extra.toLowerCase()}</span> : null}
              </p>
              {row.meals.length === 0 ? null : (
                <p className="flex flex-wrap gap-x-3 text-callout text-text">
                  {row.meals.map(({ date, frozen, meal }) => (
                    <span key={`${date}:${meal}`} className="inline-flex items-center gap-1">
                      {frozen ? <Icon icon={Snowflake} size={16} className="text-accent" /> : null}
                      <span>
                        <span className="inline-block first-letter:uppercase">{weekdayShort(locale, date)}</span>,{" "}
                        {t.plan.meals[meal].toLowerCase()}
                        {frozen ? <span className="sr-only">, {t.mealPrep.places.freezer}</span> : null}
                      </span>
                    </span>
                  ))}
                </p>
              )}
              {Option.match(row.differs, {
                onNone: () => null,
                onSome: (differs) => <p className="mt-1 text-callout text-text-muted">{differs}</p>
              })}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The dishes: a table of days where there is room for one, a list where there is not. */
export const Dishes = ({ view, roomy }: { readonly view: MealPrepView; readonly roomy: boolean }) => {
  const rows = dishRows(view)
  return Option.match(roomy ? mealDays(rows) : Option.none(), {
    onNone: () => <DishList rows={rows} />,
    onSome: (days) => <DishTable rows={rows} days={days} />
  })
}

const percent = (share: number): string => `${String(share * 100)}%`
const stretched = ({ from, length }: Stretch) => ({ left: percent(from), width: percent(length) })

/** The whole time at a glance: the hands on top, and under them what cooks without them. */
export const Rhythm = ({ view }: { readonly view: MealPrepView }) => {
  const { t } = useI18n()
  const minutes = useMinutesText()
  const { hands, marks, runs, storing } = rhythm(view)
  const { handsOnMinutes, totalMinutes } = view.timeline
  const { storingMinutes } = view.mealPrep.content
  return (
    <section className="flex flex-col gap-3">
      <div>
        <p className="text-hero text-text">{minutes(totalMinutes)}</p>
        <p className="text-callout text-text-muted">
          {t.mealPrep.handsOn(minutes(handsOnMinutes - storingMinutes), minutes(storingMinutes))}
        </p>
      </div>
      <div className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-callout text-text">
        <span className="font-semibold">{t.mealPrep.hands}</span>
        <span aria-hidden="true" className="relative h-3">
          {hands.map((stretch, index) => (
            <span
              key={index}
              className="absolute inset-y-0 rounded-xs border-r-2 border-surface-muted bg-text"
              style={stretched(stretch)}
            />
          ))}
          <span className="absolute inset-y-0 rounded-xs bg-border-strong" style={stretched(storing)} />
        </span>
        {runs.map((run, index) => (
          <div key={index} className="contents">
            <span className="min-w-0 break-words">{run.name}</span>
            <span aria-hidden="true" className="relative h-3">
              <span className="absolute inset-y-0 rounded-xs bg-accent" style={stretched(run)} />
            </span>
          </div>
        ))}
        <span />
        <span aria-hidden="true" className="relative h-4 text-caption text-text-muted tabular-nums">
          {marks.map(({ at, minutes: mark }) => (
            <span key={mark} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: percent(at) }}>
              {mark}
            </span>
          ))}
        </span>
      </div>
    </section>
  )
}

export const Equipment = ({ view }: { readonly view: MealPrepView }) => {
  const { t } = useI18n()
  const { equipment } = view.mealPrep.content
  return equipment.length === 0 ? null : (
    <section className="flex flex-col gap-2">
      <h2 className="text-headline text-text">{t.mealPrep.equipment}</h2>
      <ul className="flex flex-col gap-1.5 text-body text-text">
        {equipment.map(({ count, name }, index) => (
          <li key={index} className="flex justify-between gap-4">
            {name}
            {count === 1 ? null : <span className="text-text-muted tabular-nums">× {count}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** What happened to a covered meal since the MealPrep was written, in a sentence. */
const useChangeText = (view: MealPrepView) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  return (change: PlanChange): string => {
    const dish = view.mealPrep.content.dishes[change.dish]?.name ?? ""
    const day = dayInSentence(locale, change.meal.date)
    switch (change._tag) {
      case "MealRemoved":
        return words.mealRemoved(dish, day)
      case "MealMoved":
        return words.mealMoved(dish, day, dayInSentence(locale, change.date))
      case "RecipeReplaced":
        return words.recipeReplaced(dish, day)
      case "RecipeChanged":
        return change.deleted ? words.recipeDeleted(dish) : words.recipeChanged(dish)
      case "ServingsChanged":
        return words.servingsChanged(dish, day, change.servings)
      case "EatersChanged":
        return words.eatersChanged(dish, day)
      case "MadeBefore":
        return words.madeBefore(dish, day)
    }
  }
}

/** What no longer fits: the plan changed, a meal has passed, or food would spoil before its meal. */
export const Warnings = ({ view, overview }: { readonly view: MealPrepView; readonly overview: Overview }) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const changeText = useChangeText(view)
  const mealOf = (slotId: string) => view.meals.filter((meal) => meal.slotId === slotId)
  const open = view.storage.filter(({ dish }) => !view.mealPrep.finished.some((done) => done.dish === dish))
  const changes = [...new Set(view.planChanges.map(changeText))]
  const late = new Set(
    open.flatMap(({ dish, food, keepsUntil, missed, tooLateFor }) => {
      const entry = view.mealPrep.content.dishes[dish]
      const name = entry?.foods[food]?.name ?? ""
      return [
        ...missed.flatMap(mealOf).map(({ date }) => words.missed(entry?.name ?? "", dayInSentence(locale, date))),
        ...tooLateFor
          .flatMap(mealOf)
          .map(({ date }) => words.spoils(name, dayInSentence(locale, keepsUntil), dayInSentence(locale, date)))
      ]
    })
  )
  return changes.length === 0 && late.size === 0 ? null : (
    <section className="flex items-start gap-3 rounded-tall bg-warning-soft px-4 py-3.5 text-on-warning-soft">
      <Icon icon={TriangleAlert} size={22} className="mt-0.5 shrink-0" />
      <div className="flex min-w-0 flex-col gap-2">
        {changes.length === 0 ? null : <h2 className="text-headline">{words.planChanged}</h2>}
        <ul className="flex flex-col gap-1 text-callout">
          {[...changes, ...late].map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            overview.change(view)
          }}
          className="-ml-1 inline-flex min-h-11 cursor-pointer items-center gap-2 self-start rounded-control px-1 text-callout font-semibold underline underline-offset-4"
        >
          <Icon icon={ChefHat} size={18} />
          {words.changeWithChef}
        </button>
      </div>
    </section>
  )
}

/** The day, and what came of it once it has ended. */
export const Heading = ({
  view,
  overview,
  size
}: {
  readonly view: MealPrepView
  readonly overview: Overview
  readonly size: "text-hero" | "text-poster"
}) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const { content, cookOn } = view.mealPrep
  const standing = overview.standingOf(view)
  return (
    <div>
      <p className="text-body text-text-muted first-letter:uppercase">{dayInSentence(locale, cookOn)}</p>
      <h1 className={cx(size, "text-text")}>{content.title}</h1>
      {standing._tag === "Ended" ? (
        <p className="mt-1 text-body text-text">
          {words.ended} {standing.left.length === 0 ? words.allMade : words.notCooked(standing.left.join(", "))}
        </p>
      ) : content.overview === undefined ? null : (
        <p className="mt-1 max-w-[68ch] text-body text-text-muted">{content.overview}</p>
      )}
    </div>
  )
}

const decodeDate = Schema.decodeUnknownOption(IsoDate)

const MoveForm = ({ view, overview }: { readonly view: MealPrepView; readonly overview: Overview }) => {
  const { t } = useI18n()
  const today = useToday()
  const { cookOn } = view.mealPrep
  const [day, setDay] = useState<string>(cookOn < today ? today : cookOn)
  const chosen = Option.filter(decodeDate(day), (date) => date >= today && date !== cookOn)
  return (
    <form
      className="flex flex-col gap-4 pb-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (Option.isSome(chosen)) overview.move(view, chosen.value)
      }}
    >
      <TextField label={t.mealPrep.moveDay} type="date" min={today} required value={day} onValueChange={setDay} />
      <Button type="submit" size="lg" fullWidth disabled={overview.busy || Option.isNone(chosen)}>
        {t.mealPrep.moveSave}
      </Button>
    </form>
  )
}

export const OverviewSheets = ({ view, overview }: { readonly view: MealPrepView; readonly overview: Overview }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const close = () => {
    overview.setSheet("none")
  }
  return (
    <>
      <Sheet open={overview.sheet === "move"} onClose={close} title={words.move} closeLabel={t.close}>
        <MoveForm view={view} overview={overview} />
      </Sheet>
      <Sheet open={overview.sheet === "startOver"} onClose={close} title={words.startOverTitle} closeLabel={t.close}>
        <div className="flex flex-col gap-5 pb-4">
          <p className="text-body text-text">{words.startOverText}</p>
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" variant="secondary" onClick={close}>
              {words.startOverKeep}
            </Button>
            <Button size="lg" disabled={overview.busy} onClick={overview.startOver}>
              {words.startOver}
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  )
}
