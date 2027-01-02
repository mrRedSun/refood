import { type RecipeId, type WeekView, energyFigure, uncountedLines } from "@refood/domain"
import { cx } from "@refood/ui"
import { Option } from "effect"
import { useMemo } from "react"
import type { MacroTotalView, RecipeSummary, Week } from "../../api/planApi.ts"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { BatchSheet } from "./BatchSheet.tsx"
import { Finishing, isPrepped } from "./Finishing.tsx"
import type { PlannedDish } from "./model/dishes.ts"
import { SlotSheet } from "./SlotSheet.tsx"
import { useOpenFinish } from "./useOpenFinish.ts"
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
 * The week's figures, and only those there are: the average day and what is cooked once. `line` runs
 * them along one line under a desktop's title.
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
  const planned = view.slots.length > 0
  if (!planned && view.batches.length === 0) return null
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
      {view.batches.length === 0 ? null : (
        <section aria-label={t.plan.batchTitle} className={section}>
          <h2 className={heading}>{t.plan.batchTitle}</h2>
          <ul className={line ? "flex min-w-0 flex-1 flex-wrap gap-1" : "flex flex-col gap-0.5"}>
            {view.batches.map((batch) => (
              <li
                key={batch.recipeId}
                title={line ? t.plan.batchSummary(batch.slotIds.length, batch.servings) : undefined}
                className={cx(
                  "break-words text-footnote text-text",
                  line && "flex items-center gap-1 rounded-tag bg-surface-muted px-2 py-0.5"
                )}
              >
                <span className="min-w-0">{titleOf(Option.some(batch.recipeId))}</span>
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
  readonly recipes: readonly RecipeRecord[]
  readonly editor: WeekEditor
}) => {
  const { t } = useI18n()
  const titleOf = useRecipeTitle(recipes)
  const finish = useOpenFinish()
  const finishing = dishes.map(({ slot }) => slot).find((slot) => slot.id === finish.finishing)
  return (
    <>
      <SlotSheet
        week={week}
        target={editor.target}
        recipes={recipes}
        dishes={dishes}
        saving={editor.saving}
        onSave={editor.save}
        onState={(slot, state) => {
          editor.mark(slot, { state }, t.plan.stateSaved)
        }}
        onClose={() => {
          editor.setTarget(undefined)
        }}
      />
      {finishing === undefined || !isPrepped(finishing) ? null : (
        <Finishing
          key={finishing.id}
          slot={finishing}
          recipe={Option.flatMapNullishOr(finishing.recipeId, (id) => recipes.find((recipe) => recipe.id === id))}
          name={titleOf(finishing.recipeId)}
          saving={editor.saving}
          onEaten={() => {
            editor.mark(finishing, { eaten: true }, t.plan.markedEaten)
            finish.close()
          }}
          onClose={finish.close}
        />
      )}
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
}
