import { type RecipeId, type WeekView, energyFigure, uncountedLines } from "@refood/domain"
import { cx } from "@refood/ui"
import { Option } from "effect"
import { useMemo } from "react"
import type { MacroTotalView, RecipeSummary, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { BatchSheet } from "./BatchSheet.tsx"
import type { PlannedDish } from "./dishes.ts"
import { SlotSheet } from "./SlotSheet.tsx"
import type { WeekEditor } from "./useWeekEditor.ts"

export const Totals = ({ total }: { readonly total: MacroTotalView }) => {
  const { t, locale } = useI18n()
  return (
    <span className="block text-footnote tabular-nums text-text-muted">
      {Option.match(energyFigure(locale, total), {
        onNone: () => null,
        onSome: (figure) => (
          <>
            <span className="font-semibold text-text">
              {figure} {t.kitchen.facts.kcalPerPerson}
            </span>
            {" · "}
            {t.plan.macros(
              Math.round(total.totals.proteinG),
              Math.round(total.totals.fatG),
              Math.round(total.totals.carbsG)
            )}
          </>
        )
      })}
      {uncountedLines(total) === 0 ? null : (
        <span className="block">{t.kitchen.facts.notCounted(uncountedLines(total))}</span>
      )}
    </span>
  )
}

/** The targets the week is compared with by eye, one line each. */
export const useTargetLines = (targets: WeekView["targets"]): readonly string[] => {
  const { t } = useI18n()
  return [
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
}

export const useRecipeTitle = (recipes: readonly RecipeSummary[]) => {
  const { t } = useI18n()
  const titles = useMemo(() => new Map(recipes.map((recipe) => [recipe.id, recipe.content.title])), [recipes])
  return (id: Option.Option<RecipeId>): string =>
    Option.match(id, {
      onNone: () => t.plan.noRecipe,
      onSome: (value) => titles.get(value) ?? t.plan.unknownRecipe
    })
}

/**
 * The week's figures, and only those there are: the average day, the targets it is compared with and
 * what is cooked once. `line` runs them along one line under a desktop's title.
 */
export const WeekFigures = ({
  view,
  titleOf,
  line = false,
  className
}: {
  readonly view: WeekView
  readonly titleOf: ReturnType<typeof useRecipeTitle>
  readonly line?: boolean
  readonly className?: string
}) => {
  const { t } = useI18n()
  const targets = useTargetLines(view.targets)
  const planned = view.slots.length > 0
  if (!planned && targets.length === 0 && view.batches.length === 0) return null
  const section = line ? "flex flex-wrap items-baseline gap-x-2" : "flex flex-col gap-0.5"
  const heading = "text-footnote font-medium text-text-muted"
  return (
    <div className={cx(line ? "flex flex-wrap items-baseline gap-x-6 gap-y-1" : "flex flex-col gap-4", className)}>
      {planned ? (
        <section aria-label={t.plan.weekAverage} className={section}>
          <h2 className={heading}>{t.plan.weekAverage}</h2>
          <Totals total={view.week} />
        </section>
      ) : null}
      {targets.length === 0 ? null : (
        <section aria-label={t.plan.targets} className={section}>
          <h2 className={heading}>{t.plan.targets}</h2>
          {targets.map((target) => (
            <p key={target} className="text-footnote tabular-nums text-text">
              {target}
            </p>
          ))}
        </section>
      )}
      {view.batches.length === 0 ? null : (
        <section aria-label={t.plan.batchTitle} className={section}>
          <h2 className={heading}>{t.plan.batchTitle}</h2>
          <ul className={line ? "flex flex-wrap gap-1" : "flex flex-col gap-0.5"}>
            {view.batches.map((batch) => (
              <li
                key={batch.recipeId}
                title={line ? t.plan.batchSummary(batch.slotIds.length, batch.servings) : undefined}
                className={cx(
                  "text-footnote text-text",
                  line ? "flex max-w-56 items-center gap-1 rounded-tag bg-surface-muted px-2 py-0.5" : "break-words"
                )}
              >
                <span className={line ? "truncate" : undefined}>{titleOf(Option.some(batch.recipeId))}</span>
                {/* One line has room for the count of meals; the rest is read out and shown on hover. */}
                {line ? (
                  <span aria-hidden="true" className="shrink-0 text-text-muted tabular-nums">
                    ×{batch.slotIds.length}
                  </span>
                ) : null}
                <span className={line ? "sr-only" : "text-text-muted"}>
                  {line ? null : " · "}
                  {t.plan.batchSummary(batch.slotIds.length, batch.servings)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** The dialogs a week opens: one meal, or a batch. */
export const WeekDialogs = ({
  week,
  recipes,
  dishes,
  editor
}: {
  readonly week: Week
  readonly dishes: readonly PlannedDish[]
  readonly recipes: readonly RecipeSummary[]
  readonly editor: WeekEditor
}) => (
  <>
    <SlotSheet
      week={week}
      target={editor.target}
      recipes={recipes}
      dishes={dishes}
      saving={editor.saving}
      onSave={editor.save}
      onClose={() => {
        editor.setTarget(undefined)
      }}
    />
    <BatchSheet
      open={editor.batching}
      week={week}
      recipes={recipes}
      saving={editor.saving}
      onSave={editor.save}
      onClose={() => {
        editor.setBatching(false)
      }}
    />
  </>
)
