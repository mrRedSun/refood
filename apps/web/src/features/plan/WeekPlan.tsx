import { Meal, type MealSlot, type MealSlotId, type WeekView } from "@refood/domain"
import { Button, CloudOff, CookingPot, Icon, ListGroup, ListRow, Plus, RotateCcw, Skeleton, Users } from "@refood/ui"
import { Option } from "effect"
import type { Week } from "../../api/planApi.ts"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { Dish, DishPicture } from "./Dish.tsx"
import { dayName, days } from "./format.ts"
import { Totals, useRecipeTitle, useTargetLines, WeekDialogs } from "./parts.tsx"
import { useWeek } from "./useWeek.ts"
import { useWeekEditor } from "./useWeekEditor.ts"

const Targets = ({ targets }: { readonly targets: WeekView["targets"] }) => {
  const { t } = useI18n()
  const lines = useTargetLines(targets)
  return (
    <ListGroup heading={t.plan.targets} className="mx-4">
      <ListRow
        icon={Users}
        title={lines.length === 0 ? t.plan.noTargets : lines.join(" · ")}
        className="tabular-nums"
      />
    </ListGroup>
  )
}

interface Loaded {
  readonly week: Week
  readonly view: WeekView
  readonly recipes: readonly RecipeRecord[]
  readonly reload: () => void
}

const Days = ({ week, view, recipes, reload }: Loaded) => {
  const { t, locale } = useI18n()
  const editor = useWeekEditor(week, reload)
  const titleOf = useRecipeTitle(recipes)
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]))

  const slotsAt = (day: number, meal: Meal) =>
    view.slots.filter((entry) => entry.slot.day === day && entry.slot.meal === meal)
  const slotById = new Map<MealSlotId, MealSlot>(view.slots.map(({ slot }) => [slot.id, slot]))

  return (
    <div className="flex flex-col gap-7">
      {view.slots.length === 0 ? (
        <div className="px-4 text-center">
          <p className="text-headline text-text">{t.plan.emptyTitle}</p>
          <p className="text-callout text-text-muted">{t.plan.emptyHint}</p>
        </div>
      ) : (
        <section aria-label={t.plan.weekAverage} className="px-4">
          <h2 className="text-footnote font-medium text-text-muted">{t.plan.weekAverage}</h2>
          <Totals total={view.week} />
        </section>
      )}

      <Targets targets={view.targets} />

      <ListGroup heading={t.plan.batchTitle} className="mx-4">
        {view.batches.length === 0 ? (
          <p className="px-4 py-3 text-callout text-text-muted">{t.plan.batchEmpty}</p>
        ) : (
          view.batches.map((batch) => (
            <ListRow
              key={batch.recipeId}
              icon={CookingPot}
              title={titleOf(Option.some(batch.recipeId))}
              description={t.plan.batchSummary(batch.slotIds.filter((id) => slotById.has(id)).length, batch.servings)}
            />
          ))
        )}
        <Button
          variant="ghost"
          icon={Plus}
          fullWidth
          onClick={() => {
            editor.setBatching(true)
          }}
        >
          {t.plan.batchAdd}
        </Button>
      </ListGroup>

      <div className="flex flex-col gap-7">
        {days.map((day) => {
          const name = dayName(locale, week, day)
          const total = view.days[day]
          const planned = view.slots.some((entry) => entry.slot.day === day)
          return (
            <section key={day} aria-label={name} className="flex flex-col gap-2">
              <div className="px-4">
                <h2 className="text-headline text-text first-letter:uppercase">{name}</h2>
                {planned && total !== undefined ? <Totals total={total} /> : null}
              </div>
              <ul className="grid grid-cols-1 gap-2 px-4 sm:grid-cols-2">
                {Meal.literals.map((meal) => {
                  const filled = slotsAt(day, meal)
                  const label = t.plan.meals[meal]
                  return (
                    <li key={meal} className="flex flex-col gap-2">
                      {filled.length === 0 ? (
                        <button
                          type="button"
                          aria-label={t.plan.addSlot(label, name)}
                          onClick={() => {
                            editor.setTarget({ _tag: "Empty", day, meal })
                          }}
                          className="flex min-h-14 w-full items-center gap-2 rounded-lg border border-dashed border-border-strong/50 px-3 text-left text-callout text-text-muted transition-colors hover:bg-surface-muted active:bg-surface-pressed"
                        >
                          <Icon icon={Plus} size={16} />
                          {label}
                        </button>
                      ) : null}
                      {filled.map(({ slot, macros }) => {
                        const recipe = Option.flatMapNullishOr(slot.recipeId, (id) => byId.get(id))
                        const dish = titleOf(slot.recipeId)
                        return (
                          <div
                            key={slot.id}
                            className="flex items-start rounded-lg border border-border bg-surface shadow-card"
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
                              onChange={() => {
                                editor.setTarget({ _tag: "Filled", slot })
                              }}
                              className="flex min-w-0 flex-1 cursor-pointer gap-3 self-stretch rounded-lg p-2 text-left transition-colors hover:bg-surface-muted active:bg-surface-pressed"
                              changeClassName="m-2 ml-0"
                            >
                              <DishPicture recipe={recipe} name={dish} className="size-18 shrink-0 rounded-control" />
                              <span className="flex min-w-0 flex-col">
                                <span className="text-caption text-text-muted">{label}</span>
                                <span data-hero="title" className="text-callout font-semibold break-words text-text">
                                  {dish}
                                </span>
                                <span id={`slot-${slot.id}`} className="block">
                                  <span className="text-footnote tabular-nums text-text-muted">
                                    {t.plan.servingsCount(slot.servings)}
                                  </span>
                                  {Option.match(macros, {
                                    onNone: () => null,
                                    onSome: (total) => <Totals total={total} />
                                  })}
                                </span>
                              </span>
                            </Dish>
                          </div>
                        )
                      })}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>

      <WeekDialogs week={week} recipes={recipes} editor={editor} />
    </div>
  )
}

/** One week's meals. Mount it with the week as its key, so no other week's meals ever show. */
export const WeekPlan = ({ week }: { readonly week: Week }) => {
  const { t } = useI18n()
  const { view, recipes, retry } = useWeek(week)

  if (view.state._tag === "Failed" || recipes.state._tag === "Failed") {
    const homeless = view.state._tag === "Failed" && view.state.error._tag === "HouseholdRequired"
    return (
      <EmptyState
        icon={CloudOff}
        title={homeless ? t.plan.householdNeeded : t.plan.loadFailed}
        hint={homeless ? t.plan.emptyHint : t.signIn.failedHint}
        action={
          <Button variant="secondary" icon={RotateCcw} onClick={retry}>
            {t.tryAgain}
          </Button>
        }
      />
    )
  }
  if (view.state._tag === "Loading" || recipes.state._tag === "Loading") {
    return (
      <div role="status" aria-label={t.loading} className="flex flex-col gap-3 px-4">
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
      </div>
    )
  }
  return <Days week={week} view={view.state.value} recipes={recipes.state.value} reload={view.reload} />
}
