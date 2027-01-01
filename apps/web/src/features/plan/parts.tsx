import { type RecipeId, type WeekView, energyFigure, uncountedLines } from "@refood/domain"
import { Option } from "effect"
import { useMemo } from "react"
import type { MacroTotalView, RecipeSummary, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { BatchSheet } from "./BatchSheet.tsx"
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

/** The dialogs a week opens: one meal, or a batch. */
export const WeekDialogs = ({
  week,
  recipes,
  editor
}: {
  readonly week: Week
  readonly recipes: readonly RecipeSummary[]
  readonly editor: WeekEditor
}) => (
  <>
    <SlotSheet
      week={week}
      target={editor.target}
      recipes={recipes}
      saving={editor.saving}
      onSave={editor.save}
      onClear={editor.clear}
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
