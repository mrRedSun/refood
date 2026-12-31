import {
  Meal,
  type AgentCheckpointId,
  type MealSlot,
  type MealSlotId,
  type RecipeId,
  type SlotWrite,
  type WeekView
} from "@refood/domain"
import { Button, CloudOff, CookingPot, Icon, ListGroup, ListRow, Plus, RotateCcw, Skeleton, Users } from "@refood/ui"
import { Option, type Effect } from "effect"
import { useMemo, useState } from "react"
import type { MacroTotalView, RecipeSummary, SlotError, Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { withApi, type WebApiShape } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { BatchSheet } from "./BatchSheet.tsx"
import { dayName, days } from "./format.ts"
import { SlotSheet, type Target } from "./SlotSheet.tsx"

const Totals = ({ total }: { readonly total: MacroTotalView }) => {
  const { t } = useI18n()
  return (
    <span className="block text-footnote tabular-nums text-text-muted">
      <span className="font-semibold text-text">{t.plan.energy(Math.round(total.totals.kcal))}</span>
      {" · "}
      {t.plan.macros(Math.round(total.totals.proteinG), Math.round(total.totals.fatG), Math.round(total.totals.carbsG))}
      {total._tag === "Partial" ? <span className="block">{t.plan.partial}</span> : null}
    </span>
  )
}

const Targets = ({ targets }: { readonly targets: WeekView["targets"] }) => {
  const { t } = useI18n()
  const lines = [
    ...targets.household.map((target) => {
      switch (target._tag) {
        case "DailyEnergy":
          return t.plan.dailyEnergy(target.kcal)
        case "DailyProtein":
          return t.plan.dailyProtein(target.grams)
        case "WeeklyBudget":
          return t.plan.weeklyBudget(target.uah)
      }
    }),
    ...targets.members.map((member) => t.plan.memberEnergy(member.displayName, member.dailyKcal))
  ]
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
  readonly recipes: readonly RecipeSummary[]
  readonly reload: () => void
}

const Days = ({ week, view, recipes, reload }: Loaded) => {
  const { t, locale } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const [target, setTarget] = useState<Target | undefined>(undefined)
  const [batching, setBatching] = useState(false)
  const [saving, setSaving] = useState(false)
  const titles = useMemo(() => new Map(recipes.map((recipe) => [recipe.id, recipe.content.title])), [recipes])
  const titleOf = (id: Option.Option<RecipeId>): string =>
    Option.match(id, {
      onNone: () => t.plan.noRecipe,
      onSome: (value) => titles.get(value) ?? t.plan.unknownRecipe
    })

  const write = (
    call: (api: WebApiShape) => Effect.Effect<{ readonly checkpointId: AgentCheckpointId }, SlotError>,
    message: string
  ) => {
    setSaving(true)
    void run(withApi(call)).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        setTarget(undefined)
        setBatching(false)
        changed(message, outcome.value.checkpointId, reload)
      } else if (outcome._tag === "Err" && outcome.error._tag === "RevisionConflict") {
        setTarget(undefined)
        notify(t.plan.conflict)
      } else {
        notify(t.plan.saveFailed)
      }
      reload()
    })
  }

  const save = (slotWrite: SlotWrite) => {
    write((api) => api.putSlots(week, slotWrite), t.plan.saved)
  }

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
        <section aria-label={t.plan.weekTotal} className="px-4">
          <h2 className="text-footnote font-medium text-text-muted">{t.plan.weekTotal}</h2>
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
            setBatching(true)
          }}
        >
          {t.plan.batchAdd}
        </Button>
      </ListGroup>

      <div className="flex flex-col gap-7 lg:grid lg:grid-cols-3 lg:items-start lg:gap-x-0 2xl:grid-cols-4">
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
              <ul className="grid grid-cols-1 gap-2 px-4 sm:grid-cols-2 lg:grid-cols-1">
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
                            setTarget({ _tag: "Empty", day, meal })
                          }}
                          className="flex min-h-14 w-full items-center gap-2 rounded-lg border border-dashed border-border px-3 text-left text-callout text-text-muted transition-colors hover:bg-surface-muted active:bg-surface-pressed"
                        >
                          <Icon icon={Plus} size={16} />
                          {label}
                        </button>
                      ) : null}
                      {filled.map(({ slot, macros }) => (
                        <button
                          key={slot.id}
                          type="button"
                          aria-label={t.plan.editSlot(label, name, titleOf(slot.recipeId))}
                          // The label names the slot; servings and macros follow as its description.
                          aria-describedby={`slot-${slot.id}`}
                          onClick={() => {
                            setTarget({ _tag: "Filled", slot })
                          }}
                          className="flex min-h-14 w-full flex-col rounded-lg bg-surface-muted px-3 py-2 text-left transition-[background-color,transform] hover:bg-surface-pressed active:scale-[0.98] motion-reduce:active:scale-100"
                        >
                          <span className="text-caption text-text-muted">{label}</span>
                          <span className="text-callout font-semibold text-text">{titleOf(slot.recipeId)}</span>
                          <span id={`slot-${slot.id}`} className="block">
                            <span className="text-footnote tabular-nums text-text-muted">
                              {t.plan.servingsCount(slot.servings)}
                            </span>
                            {Option.match(macros, {
                              onNone: () => null,
                              onSome: (total) => <Totals total={total} />
                            })}
                          </span>
                        </button>
                      ))}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>

      <SlotSheet
        week={week}
        target={target}
        recipes={recipes}
        saving={saving}
        onSave={save}
        onClear={(slot) => {
          write((api) => api.removeSlot(week, slot.id, slot.version), t.plan.cleared)
        }}
        onClose={() => {
          setTarget(undefined)
        }}
      />
      <BatchSheet
        open={batching}
        week={week}
        recipes={recipes}
        saving={saving}
        onSave={save}
        onClose={() => {
          setBatching(false)
        }}
      />
    </div>
  )
}

const allRecipes = recipeCalls.list("")

/** One week's meals. Mount it with the week as its key, so no other week's meals ever show. */
export const WeekPlan = ({ week }: { readonly week: Week }) => {
  const { t } = useI18n()
  const query = useMemo(() => withApi((api) => api.week(week)), [week])
  const view = useRemote(query)
  const recipes = useRemote(allRecipes)

  const retry = () => {
    view.reload()
    recipes.reload()
  }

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
