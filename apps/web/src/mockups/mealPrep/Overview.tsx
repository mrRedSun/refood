import { Button, CalendarDays, ChefHat, ChevronLeft, CookingPot, cx, Icon, IconButton, Snowflake } from "@refood/ui"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { Frame } from "./frame.tsx"
import { BigAction, DishMark } from "./parts.tsx"
import {
  dayAt,
  freshMeal as fresh,
  equipment,
  meals,
  prepDay,
  prepDishes,
  runs,
  steps,
  totalMinutes,
  type DishId
} from "./sample.ts"
import { storingMinutes } from "./useCook.ts"
import { useShape, type Go } from "./view.ts"
import { useWords } from "./words.ts"

const week = [0, 1, 2, 3, 4] as const

const frozen = (dish: DishId, day: number): boolean => dish === "soup" && day === 4

/** The dishes down, the days across: what is made, where it goes, and how it differs from its Recipe. */
const DishTable = () => {
  const { w, tx, shortWeekday, dayNumber } = useWords()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_repeat(5,4.25rem)]">
      <div className="col-span-full grid grid-cols-subgrid items-end border-b border-border pb-2">
        <h2 className="text-headline text-text">{w.makes}</h2>
        {week.map((day) => (
          <span key={day} className="text-center text-callout text-text-muted first-letter:uppercase">
            {shortWeekday(dayAt(day))} {dayNumber(dayAt(day))}
          </span>
        ))}
      </div>
      {prepDishes.map((dish) => (
        <div key={dish.id} className="col-span-full grid grid-cols-subgrid items-center border-b border-border py-3.5">
          <div className="flex gap-4 pr-4">
            <DishMark dish={dish.id} size="lg" />
            <div className="min-w-0">
              <h3 className="text-headline text-text">
                {tx(dish.name)}
                <span className="font-normal text-text-muted">, {tx(dish.makes)}</span>
              </h3>
              <p className="max-w-[56ch] text-callout text-text-muted">{tx(dish.differs)}</p>
            </div>
          </div>
          {dish.id === "sauce" ? (
            <p className="col-span-5 flex items-center justify-end gap-2 pr-3 text-callout text-text">
              <Icon icon={Snowflake} size={18} className="text-accent" />
              {tx(dish.meals)}
            </p>
          ) : (
            week.map((day) => {
              const meal = meals.find((candidate) => candidate.day === day && candidate.dish === dish.id)
              return (
                <span key={day} className="flex flex-col items-center gap-0.5 text-callout text-text">
                  {meal === undefined ? null : (
                    <>
                      {frozen(dish.id, day) ? <Icon icon={Snowflake} size={18} className="text-accent" /> : null}
                      {w.meals[meal.meal]}
                    </>
                  )}
                </span>
              )
            })
          )}
        </div>
      ))}
      <div className="col-span-full grid grid-cols-subgrid items-center py-3.5">
        <div className="flex items-center gap-4 pr-4">
          <DishMark dish="pasta" size="lg" className="opacity-50" />
          <div>
            <h3 className="text-headline text-text-muted">{tx(fresh.name)}</h3>
            <p className="text-callout text-text-muted">{w.freshDay}</p>
          </div>
        </div>
        {week.map((day) => (
          <span key={day} className="text-center text-callout text-text-muted">
            {day === 3 ? w.meals.dinner : ""}
          </span>
        ))}
      </div>
    </div>
  )
}

const DishList = () => {
  const { w, tx } = useWords()
  return (
    <section className="flex flex-col">
      <h2 className="pb-1 text-section text-text">{w.makes}</h2>
      <ul>
        {prepDishes.map((dish) => (
          <li key={dish.id} className="flex gap-4 border-b border-border py-4">
            <DishMark dish={dish.id} size="lg" />
            <div className="min-w-0 flex-1">
              <h3 className="text-headline text-text">{tx(dish.name)}</h3>
              <p className="text-callout text-text">
                {tx(dish.makes)}. {tx(dish.meals)}.
              </p>
              <p className="mt-1 text-callout text-text-muted">{tx(dish.differs)}</p>
            </div>
          </li>
        ))}
        <li className="flex gap-4 py-4">
          <DishMark dish="pasta" size="lg" className="opacity-50" />
          <div className="min-w-0 flex-1">
            <h3 className="text-headline text-text-muted">{tx(fresh.name)}</h3>
            <p className="text-callout text-text-muted">{w.freshDay}</p>
          </div>
        </li>
      </ul>
    </section>
  )
}

const startOf = (index: number): number => steps.slice(0, index).reduce((sum, step) => sum + step.minutes, 0)
const share = (minutes: number): string => `${String((minutes / totalMinutes) * 100)}%`

/** The two hours at a glance: the hands on top, and under them what cooks without them. */
const Rhythm = () => {
  const { w, tx, length } = useWords()
  const handsOn = startOf(steps.length)
  return (
    <section className="flex flex-col gap-3">
      <div>
        <p className="text-hero text-text">{length(totalMinutes)}</p>
        <p className="text-callout text-text-muted">{w.handsOn(length(handsOn), length(storingMinutes))}</p>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-callout text-text">
        <span className="font-semibold">{w.hands}</span>
        <span aria-hidden="true" className="flex h-3 gap-0.5">
          {steps.map((step, index) => (
            <span key={index} className="rounded-xs bg-text" style={{ width: share(step.minutes) }} />
          ))}
          <span className="rounded-xs bg-border-strong" style={{ width: share(storingMinutes) }} />
        </span>
        {runs.map((run) => (
          <div key={run.id} className="contents">
            <span>{tx(run.name)}</span>
            <span aria-hidden="true" className="relative h-3">
              <span
                className="absolute inset-y-0 rounded-xs bg-accent"
                style={{ left: share(startOf(run.from + 1)), width: share(run.minutes) }}
              />
            </span>
          </div>
        ))}
        <span />
        <span aria-hidden="true" className="relative h-4 text-caption text-text-muted tabular-nums">
          {[30, 60, 90].map((at) => (
            <span key={at} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: share(at) }}>
              {at === 90 ? w.minutes(at) : at}
            </span>
          ))}
        </span>
      </div>
    </section>
  )
}

const Equipment = () => {
  const { w, tx } = useWords()
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-headline text-text">{w.equipment}</h2>
      <ul className="flex flex-col gap-1.5 text-body text-text">
        {equipment.map((item, index) => (
          <li key={index} className="flex justify-between gap-4">
            {tx(item.name)}
            {item.count === 1 ? null : <span className="tabular-nums text-text-muted">{item.count}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export const Overview = ({ go, paused }: { readonly go: Go; readonly paused: number | undefined }) => {
  const { w, weekday, longDay } = useWords()
  const shape = useShape()
  const start = paused === undefined ? w.start : w.resume(paused + 1)
  const cook = () => {
    go.to("cook")
  }
  const day = `${weekday(prepDay)}, ${longDay(prepDay)}`
  if (shape === "wide") {
    return (
      <Frame active="plan" go={go}>
        <DesktopScreen
          body="flow"
          toolbar={
            <Toolbar title={w.title}>
              <div className="ml-auto flex items-center gap-2">
                <IconButton
                  icon={ChevronLeft}
                  label={w.plan}
                  onClick={() => {
                    go.to("plan")
                  }}
                />
                <Button variant="ghost" icon={CalendarDays}>
                  {w.moveDay}
                </Button>
                <Button variant="secondary" icon={ChefHat}>
                  {w.change}
                </Button>
                <Button icon={CookingPot} onClick={cook}>
                  {start}
                </Button>
              </div>
            </Toolbar>
          }
        >
          <div className="grid flex-1 grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
            <div className="flex flex-col gap-6 px-6 py-6 xl:px-8">
              <div>
                <p className="text-body text-text-muted first-letter:uppercase">
                  {day}, {w.forTwo}
                </p>
                <h2 className="text-hero text-text">{w.promise}</h2>
                <p className="mt-1 text-body text-text-muted">{paused === undefined ? w.promiseLine : w.pausedLine}</p>
              </div>
              <DishTable />
            </div>
            <aside className="flex flex-col gap-9 bg-surface-muted px-6 py-6 xl:px-8">
              <Rhythm />
              <Equipment />
            </aside>
          </div>
        </DesktopScreen>
      </Frame>
    )
  }
  const upright = shape === "upright"
  return (
    <Frame active="plan" go={go} dock={false}>
      <div className={cx("flex flex-1 flex-col gap-8 pt-6 pb-8", upright ? "px-10" : "px-5")}>
        <div>
          <div className="mb-3 flex items-center gap-3">
            <IconButton
              size="lg"
              variant="filled"
              icon={ChevronLeft}
              label={w.plan}
              onClick={() => {
                go.to("plan")
              }}
            />
            <p className="text-body text-text-muted first-letter:uppercase">
              {day}, {w.forTwo}
            </p>
          </div>
          <h1 className={upright ? "text-poster text-text" : "text-hero text-text"}>{w.promise}</h1>
          <p className="mt-2 text-body text-text-muted">{paused === undefined ? w.promiseLine : w.pausedLine}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" icon={ChefHat}>
              {w.change}
            </Button>
            <Button variant="secondary" icon={CalendarDays}>
              {w.moveDay}
            </Button>
          </div>
        </div>
        {upright ? (
          <>
            <div className="grid grid-cols-2 gap-12">
              <Rhythm />
              <Equipment />
            </div>
            <DishTable />
          </>
        ) : (
          <>
            <Rhythm />
            <DishList />
            <Equipment />
          </>
        )}
      </div>
      <div className={cx("sticky bottom-0 bg-bg pt-2 pb-5", upright ? "px-10" : "px-5")}>
        <BigAction label={start} onPress={cook} className="w-full" />
      </div>
    </Frame>
  )
}
