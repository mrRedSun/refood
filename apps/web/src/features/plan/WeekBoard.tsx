import { Meal, type MealSlot, type WeekView, energyFigure, uncountedLines } from "@refood/domain"
import { cx, Icon, Plus } from "@refood/ui"
import { Option } from "effect"
import { useMemo, useState } from "react"
import type { MacroTotalView, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { Dish, DishPicture } from "./Dish.tsx"
import { dayName, days, shortDayName } from "./format.ts"
import { Totals, useRecipeTitle, useTargetLines } from "./parts.tsx"
import { writeFor, type Carried } from "./placing.ts"
import type { WeekEditor } from "./useWeekEditor.ts"
import { isToday } from "./week.ts"

/** A total's calories in a few words, and how many ingredients it lacks. */
const Energy = ({ total }: { readonly total: MacroTotalView }) => {
  const { t, locale } = useI18n()
  return (
    <>
      {Option.match(energyFigure(locale, total), {
        onNone: () => null,
        onSome: (figure) => (
          <span className="block">
            {figure} {t.kitchen.facts.kcalPerPerson}
          </span>
        )
      })}
      {uncountedLines(total) === 0 ? null : (
        <span className="block font-normal text-text-muted">{t.kitchen.facts.notCounted(uncountedLines(total))}</span>
      )}
    </>
  )
}

const DayTotals = ({ total }: { readonly total: MacroTotalView }) => {
  const { t } = useI18n()
  const { proteinG, fatG, carbsG } = total.totals
  return (
    <span className="block text-caption font-normal tabular-nums text-text-muted">
      <span className="block font-semibold text-text">
        <Energy total={total} />
      </span>
      {/* A narrow column breaks between two macros, never inside one. */}
      <span className="flex flex-wrap gap-x-2">
        {t.plan
          .macros(Math.round(proteinG), Math.round(fatG), Math.round(carbsG))
          .split(" · ")
          .map((macro) => (
            <span key={macro} className="whitespace-nowrap">
              {macro}
            </span>
          ))}
      </span>
    </span>
  )
}

/** The week's average day, the targets to compare it with and what is worth cooking once, side by side. */
const Summary = ({
  view,
  titleOf
}: {
  readonly view: WeekView
  readonly titleOf: ReturnType<typeof useRecipeTitle>
}) => {
  const { t } = useI18n()
  const lines = useTargetLines(view.targets)
  return (
    <div className="mx-4 mt-3 grid shrink-0 grid-cols-[minmax(0,4fr)_minmax(0,3fr)_minmax(0,5fr)] gap-4 rounded-xl border border-border bg-surface px-4 py-3 shadow-card">
      <section aria-label={t.plan.weekAverage}>
        <h2 className="text-caption text-text-muted">{t.plan.weekAverage}</h2>
        {view.slots.length === 0 ? (
          <p className="text-footnote text-text">{t.plan.emptyTitle}</p>
        ) : (
          <Totals total={view.week} />
        )}
      </section>
      <section aria-label={t.plan.targets}>
        <h2 className="text-caption text-text-muted">{t.plan.targets}</h2>
        {lines.length === 0 ? <p className="text-footnote text-text">{t.plan.noTargets}</p> : null}
        {lines.map((line) => (
          <p key={line} className="text-footnote tabular-nums text-text">
            {line}
          </p>
        ))}
      </section>
      <section aria-label={t.plan.batchTitle}>
        <h2 className="text-caption text-text-muted">{t.plan.batchTitle}</h2>
        {view.batches.length === 0 ? <p className="text-footnote text-text">{t.plan.batchEmpty}</p> : null}
        <ul className="flex flex-wrap gap-1 pt-0.5">
          {view.batches.map((batch) => {
            const title = titleOf(Option.some(batch.recipeId))
            const summary = t.plan.batchSummary(batch.slotIds.length, batch.servings)
            return (
              <li
                key={batch.recipeId}
                title={`${title} · ${summary}`}
                className="flex max-w-52 items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 text-footnote text-text"
              >
                <span className="truncate">{title}</span>
                <span aria-hidden="true" className="shrink-0 text-text-muted tabular-nums">
                  ×{batch.slotIds.length}
                </span>
                <span className="sr-only">{summary}</span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

export interface WeekBoardProps {
  readonly week: Week
  readonly view: WeekView
  readonly recipes: readonly RecipeRecord[]
  readonly editor: WeekEditor
  /** A Recipe chosen in the picker and waiting for a meal. */
  readonly picked: Carried | undefined
  /** What is being dragged. */
  readonly dragged: Carried | undefined
  readonly onDrag: (carried: Carried | undefined) => void
  readonly onPlaced: () => void
}

/**
 * The whole week at once: a column a day, a row a meal. A meal is filled from its dialog, by dropping
 * a Recipe or another meal on it, or, for the keyboard, by choosing a Recipe and then a meal.
 */
export const WeekBoard = ({ week, view, recipes, editor, picked, dragged, onDrag, onPlaced }: WeekBoardProps) => {
  const { t, locale } = useI18n()
  const titleOf = useRecipeTitle(recipes)
  const byId = useMemo(() => new Map(recipes.map((recipe) => [recipe.id, recipe])), [recipes])
  const [over, setOver] = useState<string | undefined>(undefined)
  const today = new Date()

  const place = (carried: Carried, day: number, meal: Meal) => {
    Option.map(writeFor(carried, day, meal), editor.save)
    onPlaced()
  }

  const slotsAt = (day: number, meal: Meal): readonly { slot: MealSlot; macros: Option.Option<MacroTotalView> }[] =>
    view.slots.filter((entry) => entry.slot.day === day && entry.slot.meal === meal)

  return (
    <>
      <Summary view={view} titleOf={titleOf} />
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <div className="grid min-w-[40rem] grid-cols-7 gap-1.5">
          {/* One glass band for all seven headings: the meals scroll behind it, at the cost of one blur. */}
          <div className="glass sticky top-0 z-10 col-span-7 grid grid-cols-subgrid rounded-b-lg border-b border-border-glass pt-2 pb-1">
            {days.map((day) => {
              const total = view.days[day]
              const current = isToday(week, day, today)
              return (
                <div key={day} className="flex min-w-0 flex-col gap-0.5">
                  <h2
                    aria-label={dayName(locale, week, day)}
                    aria-current={current ? "date" : undefined}
                    className={cx(
                      "self-start rounded-md px-2 py-0.5 text-callout font-semibold first-letter:uppercase",
                      current ? "bg-primary text-on-primary" : "text-text"
                    )}
                  >
                    {shortDayName(locale, week, day)}
                  </h2>
                  <span className="px-2">
                    {view.slots.some((entry) => entry.slot.day === day) && total !== undefined ? (
                      <DayTotals total={total} />
                    ) : null}
                  </span>
                </div>
              )
            })}
          </div>
          {Meal.literals.map((meal) => (
            <div key={meal} className="contents">
              <h3 className="col-span-7 pt-2 text-caption font-semibold text-text-muted">{t.plan.meals[meal]}</h3>
              {days.map((day) => {
                const name = dayName(locale, week, day)
                const label = t.plan.meals[meal]
                const filled = slotsAt(day, meal)
                const cell = `${String(day)}-${meal}`
                const emptyLabel =
                  picked === undefined ? t.plan.addSlot(label, name) : t.desktop.putHere(picked.title, label, name)
                const onAdd = () => {
                  if (picked === undefined) editor.setTarget({ _tag: "Empty", day, meal })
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
                      "flex min-h-18 min-w-0 flex-col gap-1 rounded-lg",
                      over === cell && "bg-accent-soft ring-2 ring-focus"
                    )}
                  >
                    {filled.map(({ slot, macros }) => {
                      const recipe = Option.flatMapNullishOr(slot.recipeId, (id) => byId.get(id))
                      const dish = titleOf(slot.recipeId)
                      return (
                        <div
                          key={slot.id}
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.setData("text/plain", dish)
                            onDrag({ _tag: "Slot", slot, title: dish })
                          }}
                          onDragEnd={() => {
                            onDrag(undefined)
                            setOver(undefined)
                          }}
                          className="relative flex flex-1"
                        >
                          <Dish
                            week={week}
                            slot={slot}
                            recipe={recipe}
                            names={{
                              open: t.plan.openSlot(label, name, dish),
                              change: t.plan.editSlot(label, name, dish)
                            }}
                            describedBy={`slot-${slot.id}`}
                            title={dish}
                            onChange={() => {
                              editor.setTarget({ _tag: "Filled", slot })
                            }}
                            className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-lg border border-border bg-surface p-1.5 text-left shadow-card transition-[background-color,box-shadow] hover:bg-surface-muted hover:shadow-floating active:cursor-grabbing"
                            changeClassName="absolute top-1.5 right-1.5 shadow-raised"
                          >
                            <DishPicture
                              recipe={recipe}
                              name={dish}
                              className="aspect-[4/3] w-full shrink-0 rounded-md"
                            />
                            <span
                              data-hero="title"
                              className="line-clamp-4 text-footnote font-semibold break-words hyphens-auto text-text"
                            >
                              {dish}
                            </span>
                            <span id={`slot-${slot.id}`} className="block text-caption tabular-nums text-text-muted">
                              {t.plan.servingsCount(slot.servings)}
                              {Option.match(macros, {
                                onNone: () => null,
                                onSome: (total) => <Energy total={total} />
                              })}
                            </span>
                          </Dish>
                        </div>
                      )
                    })}
                    {filled.length === 0 || picked !== undefined ? (
                      <button
                        type="button"
                        aria-label={emptyLabel}
                        onClick={onAdd}
                        className={cx(
                          "flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed text-text-muted transition-colors hover:border-border-strong hover:bg-surface-muted hover:text-text active:bg-surface-pressed",
                          filled.length === 0 ? "min-h-18 flex-1" : "h-11 dense:h-7",
                          picked === undefined ? "border-border-strong/50" : "border-accent bg-accent-soft/40"
                        )}
                      >
                        <Icon icon={Plus} size={16} />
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
