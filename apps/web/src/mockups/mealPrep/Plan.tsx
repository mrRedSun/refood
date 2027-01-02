import { Button, Check, CookingPot, cx, Icon } from "@refood/ui"
import { useState } from "react"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { Frame } from "./frame.tsx"
import { DishMark, StateMark } from "./parts.tsx"
import { dayAt, meals, type MealState, type PlannedMeal } from "./sample.ts"
import { useShape, type Go } from "./view.ts"
import { useWords } from "./words.ts"

/** Before a MealPrep is planned, once it is, and the day after it was cooked. */
export const planStates = ["offer", "planned", "cooked"] as const
export type PlanState = (typeof planStates)[number]

const days = [0, 1, 2, 3, 4, 5, 6] as const
/** The Monday after the cooking; before it, the week has not begun. */
const todayIn = (state: PlanState): number => (state === "cooked" ? 0 : -1)

interface Board {
  readonly state: PlanState
  readonly today: number
  readonly eaten: ReadonlySet<string>
  readonly eat: (id: string) => void
  readonly go: Go
}

const Eaten = ({
  meal,
  board,
  className
}: {
  readonly meal: PlannedMeal
  readonly board: Board
  readonly className?: string
}) => {
  const { w, tx } = useWords()
  const on = board.eaten.has(meal.id)
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={w.markEaten(tx(meal.name))}
      onClick={() => {
        board.eat(meal.id)
      }}
      className={cx(
        "flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control px-3 text-callout font-semibold transition-transform active:scale-[0.97]",
        on ? "text-accent" : "bg-surface text-text shadow-raised",
        className
      )}
    >
      <Icon icon={Check} size={18} />
      {w.eaten}
    </button>
  )
}

/** The meal's state in a sign and a word, with what is left to do and how long it takes. */
const Todo = ({
  meal,
  board,
  large = false
}: {
  readonly meal: PlannedMeal
  readonly board: Board
  readonly large?: boolean
}) => {
  const { w, tx } = useWords()
  const state = board.state === "cooked" ? meal.after : "uncooked"
  return (
    <span className={cx("flex items-start gap-2 text-text", large ? "text-body" : "text-callout")}>
      <span className="pt-0.5">
        <StateMark state={state} size={large ? 20 : 17} />
      </span>
      <span>
        <span className="font-semibold">{w.states[state]}</span>
        <br />
        {tx(board.state === "cooked" ? meal.todo : meal.whole)}
      </span>
    </span>
  )
}

/** The way into the short guide of a Prepped meal. */
const FinishButton = ({ meal, board }: { readonly meal: PlannedMeal; readonly board: Board }) => {
  const { w } = useWords()
  return board.state !== "cooked" || meal.after !== "prepped" || board.eaten.has(meal.id) ? null : (
    <button
      type="button"
      onClick={() => {
        open(board, meal)
      }}
      className="flex min-h-11 cursor-pointer items-center justify-center rounded-control bg-primary px-4 text-callout font-semibold text-on-primary transition-transform active:scale-[0.97]"
    >
      {w.action.prepped}
    </button>
  )
}

const open = (board: Board, meal: PlannedMeal) => {
  if (board.state === "cooked" && meal.after === "prepped") board.go.to("finish")
}

const Column = ({ day, board }: { readonly day: number; readonly board: Board }) => {
  const { w, tx, weekday, dayNumber } = useWords()
  const today = day === board.today
  return (
    <section
      className={cx(
        "flex min-w-0 flex-col gap-3 border-l border-border px-4 pt-4 pb-6 first:border-l-0",
        today && "bg-accent-soft"
      )}
    >
      <h2 className="flex flex-col">
        <span
          className={cx(
            "text-callout first-letter:uppercase",
            today ? "font-semibold text-on-accent-soft" : "text-text-muted"
          )}
        >
          {today ? w.today : weekday(dayAt(day))}
        </span>
        <span className="text-title text-text tabular-nums">{dayNumber(dayAt(day))}</span>
      </h2>
      {(["lunch", "dinner"] as const).map((slot) => {
        const meal = meals.find((candidate) => candidate.day === day && candidate.meal === slot)
        if (meal === undefined) {
          return <div key={slot} className={slot === "lunch" ? "min-h-66" : "min-h-40"} />
        }
        const done = board.eaten.has(meal.id)
        return (
          <article key={slot} className={cx("flex flex-col gap-2.5", slot === "lunch" && "min-h-66")}>
            <button
              type="button"
              onClick={() => {
                open(board, meal)
              }}
              className={cx("flex cursor-pointer flex-col items-start gap-2 text-left", done && "opacity-60")}
            >
              <span className="text-callout text-text-muted">{w.meals[slot]}</span>
              <DishMark dish={meal.dish} size="lg" />
              <span className="text-headline text-text hyphens-auto">{tx(meal.name)}</span>
              {done ? null : <Todo meal={meal} board={board} />}
              {meal.ahead === undefined || board.state !== "cooked" ? null : (
                <span className="text-callout text-text-muted">{tx(meal.ahead)}</span>
              )}
            </button>
            <div className="flex flex-col gap-2 self-start">
              <FinishButton meal={meal} board={board} />
              {day <= board.today ? <Eaten meal={meal} board={board} /> : null}
            </div>
          </article>
        )
      })}
    </section>
  )
}

/** What the plan says about cooking ahead: an offer, a date, or that it is done. */
const Band = ({ board, narrow }: { readonly board: Board; readonly narrow: boolean }) => {
  const { w } = useWords()
  const left = (state: MealState) => meals.filter(({ id, after }) => after === state && !board.eaten.has(id)).length
  const text = {
    offer: { title: w.offer, line: w.offerLine, action: w.offerAction },
    planned: { title: w.ahead, line: w.aheadLine, action: w.open },
    cooked: { title: w.cooked, line: w.cookedLine(left("cooked"), left("prepped"), left("uncooked")), action: w.open }
  }[board.state]
  const quiet = board.state === "cooked"
  return (
    <div
      className={cx(
        "flex gap-x-6 gap-y-3",
        narrow ? "flex-col px-5" : "items-center px-6 lg:px-4",
        quiet ? "py-3" : "bg-accent-soft py-5 text-on-accent-soft"
      )}
    >
      <div className={cx("min-w-0 flex-1", quiet && "text-text")}>
        <p className={quiet ? "text-headline" : "text-title"}>{text.title}</p>
        <p className={cx("text-callout", quiet && "text-text-muted")}>{text.line}</p>
      </div>
      {quiet ? null : (
        <Button
          icon={CookingPot}
          className={narrow ? "self-start" : ""}
          onClick={() => {
            board.go.to("overview")
          }}
        >
          {text.action}
        </Button>
      )}
    </div>
  )
}

const MealRow = ({
  meal,
  board,
  large
}: {
  readonly meal: PlannedMeal
  readonly board: Board
  readonly large: boolean
}) => {
  const { w, tx } = useWords()
  const done = board.eaten.has(meal.id)
  return (
    <li className="flex items-center gap-3 py-2.5">
      <button
        type="button"
        onClick={() => {
          open(board, meal)
        }}
        className={cx("flex min-w-0 flex-1 cursor-pointer items-start gap-3.5 text-left", done && "opacity-60")}
      >
        <DishMark dish={meal.dish} size="lg" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-callout text-text-muted">{w.meals[meal.meal]}</span>
          <span className={cx("text-text", large ? "text-title" : "text-headline")}>{tx(meal.name)}</span>
          {done ? null : <Todo meal={meal} board={board} large={large} />}
          {meal.ahead === undefined || board.state !== "cooked" ? null : (
            <span className="text-callout text-text-muted">{tx(meal.ahead)}</span>
          )}
        </span>
      </button>
      <div className={cx("flex flex-col gap-2", large && "sm:flex-row")}>
        <FinishButton meal={meal} board={board} />
        {meal.day <= board.today ? <Eaten meal={meal} board={board} /> : null}
      </div>
    </li>
  )
}

export const Plan = ({ go, state }: { readonly go: Go; readonly state: PlanState }) => {
  const { w, weekday, longDay } = useWords()
  const shape = useShape()
  const [eaten, setEaten] = useState<ReadonlySet<string>>(() => new Set(state === "cooked" ? ["mon-lunch"] : []))
  const board: Board = {
    state,
    today: todayIn(state),
    eaten,
    go,
    eat: (id) => {
      setEaten((all) => {
        const next = new Set(all)
        if (!next.delete(id)) next.add(id)
        return next
      })
    }
  }
  const prep = (
    <Button
      variant="secondary"
      icon={CookingPot}
      onClick={() => {
        go.to("overview")
      }}
    >
      {w.offerAction}
    </Button>
  )
  if (shape === "wide") {
    return (
      <Frame active="plan" go={go}>
        <DesktopScreen
          body="flow"
          toolbar={
            <Toolbar title={w.plan}>
              <p className="text-body text-text-muted">{w.week}</p>
              {state === "cooked" ? <div className="ml-auto">{prep}</div> : null}
            </Toolbar>
          }
        >
          <Band board={board} narrow={false} />
          <div className="grid flex-1 grid-cols-7 border-t border-border">
            {days.map((day) => (
              <Column key={day} day={day} board={board} />
            ))}
          </div>
        </DesktopScreen>
      </Frame>
    )
  }
  const upright = shape === "upright"
  return (
    <Frame active="plan" go={go}>
      <header className={cx("flex items-center justify-between gap-3 pt-5 pb-3", upright ? "px-6" : "px-5")}>
        <div>
          <h1 className="text-display text-text">{w.plan}</h1>
          <p className="text-callout text-text-muted">{w.week}</p>
        </div>
        {state === "cooked" ? prep : null}
      </header>
      <Band board={board} narrow={!upright} />
      <div className={cx("flex flex-col", upright ? "px-6" : "px-5")}>
        {days
          .filter((day) => meals.some((meal) => meal.day === day))
          .map((day) => (
            <section
              key={day}
              className={cx("border-t border-border pt-4 pb-3", upright && "grid grid-cols-[9rem_minmax(0,1fr)] gap-4")}
            >
              <h2
                className={cx(
                  "text-headline first-letter:uppercase",
                  day === board.today ? "text-accent" : "text-text"
                )}
              >
                {day === board.today ? w.today : weekday(dayAt(day))}
                <span className={cx("font-normal text-text-muted", upright && "block")}>
                  {upright ? "" : ", "}
                  {longDay(dayAt(day))}
                </span>
              </h2>
              <ul>
                {meals
                  .filter((meal) => meal.day === day)
                  .map((meal) => (
                    <MealRow key={meal.id} meal={meal} board={board} large={day === board.today} />
                  ))}
              </ul>
            </section>
          ))}
      </div>
    </Frame>
  )
}
