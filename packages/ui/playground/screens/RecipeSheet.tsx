import { useState } from "react"
import { Button, IconButton, Minus, Play, Plus, Sheet } from "../../src/index.ts"
import { formatAmount, recipeById, type SampleRecipe } from "../data.ts"
import type { Dictionary, Locale } from "../i18n.ts"

export interface RecipeSheetProps {
  readonly t: Dictionary
  readonly locale: Locale
  readonly recipeId: string | undefined
  readonly open: boolean
  readonly onClose: () => void
  readonly onStartCooking: (id: string) => void
}

export const RecipeSheet = ({ t, locale, recipeId, open, onClose, onStartCooking }: RecipeSheetProps) => {
  const recipe = recipeId === undefined ? undefined : recipeById(recipeId)
  return (
    <Sheet
      open={open && recipe !== undefined}
      onClose={onClose}
      title={recipe?.title[locale] ?? ""}
      closeLabel={t.close}
      footer={
        recipe === undefined ? undefined : (
          <Button
            size="lg"
            fullWidth
            icon={Play}
            onClick={() => {
              onStartCooking(recipe.id)
            }}
          >
            {t.recipes.startCooking}
          </Button>
        )
      }
    >
      {recipe === undefined ? null : <RecipeDetail key={recipe.id} t={t} locale={locale} recipe={recipe} />}
    </Sheet>
  )
}

const RecipeDetail = ({
  t,
  locale,
  recipe
}: {
  readonly t: Dictionary
  readonly locale: Locale
  readonly recipe: SampleRecipe
}) => {
  const [servings, setServings] = useState(recipe.servings)
  const scale = servings / recipe.servings
  return (
    <div className="flex flex-col gap-6 pb-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-callout text-text-muted">{t.recipes.minutes(recipe.minutes)}</p>
        <div className="flex items-center gap-1 rounded-control bg-surface-muted">
          <IconButton
            icon={Minus}
            label={t.recipes.fewer}
            disabled={servings <= 1}
            onClick={() => {
              setServings((current) => Math.max(1, current - 1))
            }}
          />
          <span aria-live="polite" className="min-w-22 text-center text-callout font-medium tabular-nums text-text">
            {t.recipes.servings(servings)}
          </span>
          <IconButton
            icon={Plus}
            label={t.recipes.more}
            disabled={servings >= 12}
            onClick={() => {
              setServings((current) => Math.min(12, current + 1))
            }}
          />
        </div>
      </div>

      <section className="flex flex-col gap-1">
        <h3 className="text-headline text-text">{t.recipes.ingredients}</h3>
        <ul className="divide-y divide-border">
          {recipe.ingredients.map((ingredient) => (
            <li key={ingredient.name.en} className="flex min-h-12 items-center justify-between gap-4 py-2 text-body">
              <span className="text-text">{ingredient.name[locale]}</span>
              <span className="shrink-0 tabular-nums text-text-muted">{formatAmount(locale, ingredient, scale)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-headline text-text">{t.recipes.steps}</h3>
        <ol className="flex flex-col gap-4">
          {recipe.steps.map((step, index) => (
            <li key={step.text.en} className="flex gap-3 text-body text-text">
              <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-text-muted">{index + 1}</span>
              <span>{step.text[locale]}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
