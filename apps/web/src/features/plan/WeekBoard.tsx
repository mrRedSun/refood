import { Meal, type MealPrepSummary, type WeekView } from "@refood/domain"
import { cx, Icon, Plus, useSpring } from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useMemo, useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { DishCard, Energy } from "./DishCard.tsx"
import { EmptyWeek } from "./EmptyWeek.tsx"
import { dayName, days, shortDayName } from "./format.ts"
import { useRecipeTitle, WeekFigures } from "./parts.tsx"
import { writeFor, type Carried } from "./placing.ts"
import { useMealProgress } from "./useMealProgress.ts"
import type { WeekEditor } from "./useWeekEditor.ts"
import { standingOf } from "./model/week.ts"

export interface WeekBoardProps {
  readonly week: Week
  readonly view: WeekView
  readonly recipes: readonly RecipeRecord[]
  /** The active MealPreps, so a meal can say which one makes it. */
  readonly preps: readonly MealPrepSummary[]
  readonly editor: WeekEditor
  /** A Recipe chosen in the picker and waiting for a meal. */
  readonly picked: Carried | undefined
  /** What is being dragged. */
  readonly dragged: Carried | undefined
  readonly onDrag: (carried: Carried | undefined) => void
  readonly onPlaced: () => void
}

/**
 * The whole week at once: a column a day, a row a meal. A meal is filled from its "+", by dropping a
 * Recipe or another meal on it, or, for the keyboard, by choosing a Recipe and then a meal.
 */
export const WeekBoard = ({
  week,
  view,
  recipes,
  preps,
  editor,
  picked,
  dragged,
  onDrag,
  onPlaced
}: WeekBoardProps) => {
  const { t, locale } = useI18n()
  const { reduced, transition } = useSpring("layout")
  const titleOf = useRecipeTitle(recipes)
  const byId = useMemo(() => new Map(recipes.map((recipe) => [recipe.id, recipe])), [recipes])
  const [over, setOver] = useState<string | undefined>(undefined)
  const now = new Date()
  const standings = days.map((day) => standingOf(week, day, now))
  const today = days.find((day) => standings[day] === "today")
  const placing = picked !== undefined || dragged !== undefined
  const progressOf = useMealProgress(
    week,
    view.slots.map(({ slot }) => slot),
    preps
  )

  const place = (carried: Carried, day: number, meal: Meal) => {
    Option.map(writeFor(carried, day, meal), editor.save)
    onPlaced()
  }

  return (
    <>
      {view.slots.length === 0 ? <EmptyWeek week={week} editor={editor} today={today} className="mx-5" /> : null}
      <WeekFigures view={view} titleOf={titleOf} line className="shrink-0 px-5" />
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-4">
        <div className="relative isolate grid min-w-[40rem] grid-cols-7 gap-1.5">
          {/* Today's column, behind its heading and every one of its meals. */}
          {today === undefined ? null : (
            <div
              aria-hidden="true"
              className="absolute inset-y-0 -z-10 w-[calc((100%-2.25rem)/7)] rounded-xl bg-accent-soft/40"
              style={{ left: `calc((100% + 0.375rem) / 7 * ${String(today)})` }}
            />
          )}
          {/* One glass band for all seven headings: the meals scroll behind it, at the cost of one blur. It runs
              the panel's width, and its columns stay over the meals'. */}
          <div className="glass sticky top-0 z-10 col-span-7 -mx-5 grid grid-cols-subgrid border-b border-border-glass px-5 pt-3 pb-1.5">
            {days.map((day) => {
              const total = view.days[day]
              const current = standings[day] === "today"
              return (
                <div key={day} className="flex min-w-0 flex-col items-start gap-0.5">
                  <h2
                    aria-label={dayName(locale, week, day)}
                    aria-current={current ? "date" : undefined}
                    className={cx(
                      "rounded-tag px-2 py-0.5 text-headline first-letter:uppercase",
                      current
                        ? "bg-primary text-on-primary"
                        : standings[day] === "past"
                          ? "text-text-muted"
                          : "text-text"
                    )}
                  >
                    {shortDayName(locale, week, day)}
                  </h2>
                  <span className="min-h-4 px-2 text-footnote tabular-nums text-text-muted">
                    {view.slots.some((entry) => entry.slot.day === day) && total !== undefined ? (
                      <Energy total={total} />
                    ) : null}
                  </span>
                </div>
              )
            })}
          </div>
          {Meal.literals.map((meal) => (
            <div key={meal} className="contents">
              <h3 className="col-span-7 px-2 pt-2 text-footnote font-semibold text-text-muted">{t.plan.meals[meal]}</h3>
              {days.map((day) => {
                const planned = view.slots.some((entry) => entry.slot.meal === meal)
                const name = dayName(locale, week, day)
                const label = t.plan.meals[meal]
                const filled = view.slots.filter((entry) => entry.slot.day === day && entry.slot.meal === meal)
                const cell = `${String(day)}-${meal}`
                const emptyLabel =
                  picked === undefined ? t.plan.addSlot(label, name) : t.desktop.putHere(picked.title, label, name)
                const onAdd = () => {
                  if (picked === undefined) editor.setTarget({ _tag: "Add", day, meal, choose: false })
                  else place(picked, day, meal)
                }
                return (
                  <div
                    key={cell}
                    data-testid={`cell-${cell}`}
                    onDragOver={(event) => {
                      if (dragged === undefined) return
                      event.preventDefault()
                      setOver(cell)
                    }}
                    onDragLeave={(event) => {
                      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                        setOver((current) => (current === cell ? undefined : current))
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      setOver(undefined)
                      if (dragged !== undefined) place(dragged, day, meal)
                    }}
                    className={cx(
                      "flex min-w-0 flex-col gap-1.5 rounded-xl",
                      over === cell && "bg-accent-soft ring-2 ring-focus"
                    )}
                  >
                    {filled.map((entry) => {
                      const { slot } = entry
                      const dish = titleOf(slot.recipeId)
                      return (
                        <motion.div
                          key={slot.id}
                          {...(reduced ? {} : { layoutId: `dish-${slot.id}` })}
                          transition={transition}
                          className="flex flex-1 flex-col"
                        >
                          <div
                            draggable
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/plain", dish)
                              onDrag({ _tag: "Slot", slot, title: dish })
                            }}
                            onDragEnd={() => {
                              onDrag(undefined)
                              setOver(undefined)
                            }}
                            className="flex flex-1 flex-col"
                          >
                            <DishCard
                              week={week}
                              entry={entry}
                              recipe={Option.flatMapNullishOr(slot.recipeId, (id) => byId.get(id))}
                              name={dish}
                              day={name}
                              shape="tile"
                              past={standings[day] === "past"}
                              progress={progressOf(slot)}
                              editor={editor}
                            />
                          </div>
                        </motion.div>
                      )
                    })}
                    {filled.length === 0 || picked !== undefined ? (
                      <button
                        type="button"
                        aria-label={emptyLabel}
                        onClick={onAdd}
                        className={cx(
                          "flex w-full min-w-0 cursor-pointer items-center justify-center gap-1 border px-1 text-footnote font-medium text-text-muted transition-[background-color,border-color,color] hover:border-border-strong hover:bg-surface-muted hover:text-text active:bg-surface-pressed",
                          filled.length === 0 ? "min-h-11 flex-1" : "h-11 dense:h-9",
                          // A row with no dish is a line of controls; one with dishes is as tall as their cards.
                          planned ? "rounded-xl" : "rounded-control",
                          placing
                            ? "border-dashed border-accent/60 bg-accent-soft/30"
                            : "border-border bg-surface-muted/40"
                        )}
                      >
                        <Icon icon={Plus} size={16} />
                        <span className="truncate">{label}</span>
                      </button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
