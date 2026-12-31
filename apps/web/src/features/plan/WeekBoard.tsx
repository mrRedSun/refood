import { Meal, type MealSlot, type WeekView } from "@refood/domain"
import { cx, Icon, Plus } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import type { MacroTotalView, RecipeSummary, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { dayName, days, shortDayName } from "./format.ts"
import { Totals, useRecipeTitle, useTargetLines } from "./parts.tsx"
import { writeFor, type Carried } from "./placing.ts"
import type { WeekEditor } from "./useWeekEditor.ts"
import { isToday } from "./week.ts"

const DayTotals = ({ total }: { readonly total: MacroTotalView }) => {
  const { t } = useI18n()
  const { kcal, proteinG, fatG, carbsG } = total.totals
  return (
    <span className="block text-caption font-normal tabular-nums text-text-muted">
      <span className="block font-semibold text-text">
        {total._tag === "Partial" ? "≥ " : ""}
        {t.plan.energy(Math.round(kcal))}
      </span>
      {t.plan.macros(Math.round(proteinG), Math.round(fatG), Math.round(carbsG))}
    </span>
  )
}

/** The week's total, the targets to compare it with and what is worth cooking once, side by side. */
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
    <div className="grid shrink-0 grid-cols-3 gap-4 border-b border-border px-4 py-3">
      <section aria-label={t.plan.weekTotal}>
        <h2 className="text-caption text-text-muted">{t.plan.weekTotal}</h2>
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
        <ul>
          {view.batches.map((batch) => (
            <li key={batch.recipeId} className="truncate text-footnote text-text">
              {titleOf(Option.some(batch.recipeId))}
              <span className="text-text-muted">
                {" · "}
                {t.plan.batchSummary(batch.slotIds.length, batch.servings)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

export interface WeekBoardProps {
  readonly week: Week
  readonly view: WeekView
  readonly recipes: readonly RecipeSummary[]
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
          {days.map((day) => {
            const total = view.days[day]
            const current = isToday(week, day, today)
            return (
              <div key={day} className="sticky top-0 z-10 flex flex-col gap-0.5 bg-bg pt-2 pb-1">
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
                    onDragLeave={() => {
                      setOver((current) => (current === cell ? undefined : current))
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
                    {filled.map(({ slot, macros }) => (
                      <div
                        key={slot.id}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData("text/plain", titleOf(slot.recipeId))
                          onDrag({ _tag: "Slot", slot, title: titleOf(slot.recipeId) })
                        }}
                        onDragEnd={() => {
                          onDrag(undefined)
                          setOver(undefined)
                        }}
                        className="flex flex-1"
                      >
                        <button
                          type="button"
                          aria-label={t.plan.editSlot(label, name, titleOf(slot.recipeId))}
                          aria-describedby={`slot-${slot.id}`}
                          title={titleOf(slot.recipeId)}
                          onClick={() => {
                            editor.setTarget({ _tag: "Filled", slot })
                          }}
                          className="flex w-full min-w-0 cursor-grab flex-col justify-between gap-1 rounded-lg bg-surface-muted p-2 text-left transition-colors hover:bg-surface-pressed active:cursor-grabbing"
                        >
                          <span className="line-clamp-3 text-footnote font-semibold break-words hyphens-auto text-text">
                            {titleOf(slot.recipeId)}
                          </span>
                          <span id={`slot-${slot.id}`} className="block text-caption tabular-nums text-text-muted">
                            {t.plan.servingsCount(slot.servings)}
                            {Option.match(macros, {
                              onNone: () => null,
                              onSome: (total) => (
                                <span className="block">{t.plan.energy(Math.round(total.totals.kcal))}</span>
                              )
                            })}
                          </span>
                        </button>
                      </div>
                    ))}
                    {filled.length === 0 || picked !== undefined ? (
                      <button
                        type="button"
                        aria-label={emptyLabel}
                        onClick={onAdd}
                        className={cx(
                          "flex w-full cursor-pointer items-center justify-center rounded-lg border border-dashed text-text-muted transition-colors hover:border-border-strong hover:bg-surface-muted hover:text-text active:bg-surface-pressed",
                          filled.length === 0 ? "min-h-18 flex-1" : "h-7",
                          picked === undefined ? "border-border" : "border-accent bg-accent-soft/40"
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
