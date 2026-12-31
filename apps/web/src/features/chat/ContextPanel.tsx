import { Meal, type RecipeId } from "@refood/domain"
import { Button, ChefHat, Icon, IconButton, RotateCcw, SegmentedControl, Skeleton, X } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, useMemo, useRef, useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { useRemote } from "../../api/useRemote.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { dayName, days } from "../plan/format.ts"
import { useWeek } from "../plan/useWeek.ts"
import { weekOf } from "../plan/week.ts"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"
import { amountText } from "../recipes/model/amounts.ts"

const Failed = ({ onRetry }: { readonly onRetry: () => void }) => {
  const { t } = useI18n()
  return (
    <div role="alert" className="flex flex-col items-start gap-2 p-4">
      <p className="text-callout text-text-muted">{t.desktop.panelFailed}</p>
      <Button variant="secondary" icon={RotateCcw} onClick={onRetry}>
        {t.tryAgain}
      </Button>
    </div>
  )
}

const Loading = () => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className="flex flex-col gap-3 p-4">
      <Skeleton className="h-10 w-full rounded-md" />
      <Skeleton className="h-10 w-full rounded-md" />
      <Skeleton className="h-10 w-2/3 rounded-md" />
    </div>
  )
}

/** This week's meals, day by day, read again after each reply in case it changed them. */
const WeekSummary = ({ week, streaming }: { readonly week: Week; readonly streaming: boolean }) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { view, recipes, retry } = useWeek(week)
  const wasStreaming = useRef(streaming)
  useEffect(() => {
    if (wasStreaming.current && !streaming) retry()
    wasStreaming.current = streaming
  }, [streaming, retry])

  if (view.state._tag === "Failed" || recipes.state._tag === "Failed") return <Failed onRetry={retry} />
  if (view.state._tag === "Loading" || recipes.state._tag === "Loading") return <Loading />
  const titles = new Map(recipes.state.value.map((recipe) => [recipe.id, recipe.content.title]))
  const slots = view.state.value.slots.map(({ slot }) => slot)
  return (
    <div className="flex flex-col gap-3 p-4">
      {slots.length === 0 ? (
        <p className="text-callout text-text-muted">{t.plan.emptyTitle}</p>
      ) : (
        days.map((day) => {
          const planned = Meal.literals.flatMap((meal) =>
            slots.filter((slot) => slot.day === day && slot.meal === meal)
          )
          return planned.length === 0 ? null : (
            <section key={day} className="flex flex-col gap-1">
              <h3 className="text-footnote font-semibold text-text first-letter:uppercase">
                {dayName(locale, week, day)}
              </h3>
              <ul className="flex flex-col gap-1">
                {planned.map((slot) => (
                  <li key={slot.id} className="flex gap-2 rounded-md bg-surface-muted px-2.5 py-1.5">
                    <span className="w-20 shrink-0 text-caption text-text-muted">{t.plan.meals[slot.meal]}</span>
                    <span className="min-w-0 flex-1 text-footnote text-text">
                      {Option.match(slot.recipeId, {
                        onNone: () => t.plan.noRecipe,
                        onSome: (id) => titles.get(id) ?? t.plan.unknownRecipe
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}
      <Button
        variant="secondary"
        onClick={() => {
          void navigate({ to: "/plan" })
        }}
      >
        {t.desktop.openPlan}
      </Button>
    </div>
  )
}

const RecipeSummaryPanel = ({ id }: { readonly id: RecipeId }) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload } = useRemote(query)
  switch (state._tag) {
    case "Loading":
      return <Loading />
    case "Failed":
      return <Failed onRetry={reload} />
    case "Ready": {
      const recipe = state.value
      return (
        <div className="flex flex-col gap-3 p-4">
          <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-surface-muted text-text-muted">
            {Option.match(recipe.photo, {
              onNone: () => <Icon icon={ChefHat} size={36} />,
              onSome: (photo) => <img src={photo.url} alt="" className="size-full object-cover" />
            })}
          </div>
          <h3 className="text-headline text-text">{recipe.content.title}</h3>
          <p className="text-footnote text-text-muted">{t.kitchen.facts.servings(recipe.content.servings)}</p>
          <ul className="divide-y divide-border">
            {recipe.content.ingredients.map((ingredient, index) => (
              <li key={`${ingredient.name}-${String(index)}`} className="flex justify-between gap-3 py-1.5">
                <span className="text-footnote text-text">{ingredient.name}</span>
                <span className="text-right text-footnote tabular-nums text-text-muted">
                  {amountText(t, locale, ingredient)}
                </span>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({ to: "/recipes/$recipeId", params: { recipeId: recipe.id } })
            }}
          >
            {t.desktop.openRecipe}
          </Button>
        </div>
      )
    }
  }
}

/** Beside the conversation: what it is about, the Recipe under discussion or this week's plan. */
export const ContextPanel = ({
  recipe,
  streaming,
  onClose,
  className
}: {
  readonly recipe: Option.Option<RecipeId>
  readonly streaming: boolean
  readonly onClose: () => void
  readonly className?: string
}) => {
  const { t } = useI18n()
  // The Member's pick, until the talk turns to another Recipe.
  const [picked, setPicked] = useState<{ readonly about: string; readonly tab: "week" | "recipe" } | undefined>(
    undefined
  )
  const about = Option.getOrElse(recipe, () => "")
  const tab = picked?.about === about ? picked.tab : Option.isSome(recipe) ? "recipe" : "week"
  const week = weekOf(new Date())
  return (
    <aside aria-label={t.desktop.about} className={className}>
      <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border px-4">
        {Option.isSome(recipe) ? (
          <SegmentedControl
            className="min-w-0 flex-1"
            label={t.desktop.about}
            value={tab}
            options={[
              { value: "recipe", label: t.plan.recipe },
              { value: "week", label: t.plan.title }
            ]}
            onChange={(next) => {
              setPicked({ about, tab: next })
            }}
          />
        ) : (
          <h2 className="min-w-0 flex-1 truncate text-headline text-text">{t.plan.title}</h2>
        )}
        <IconButton icon={X} label={t.desktop.hidePanel} onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "recipe" && Option.isSome(recipe) ? (
          <RecipeSummaryPanel key={recipe.value} id={recipe.value} />
        ) : (
          <WeekSummary key={week} week={week} streaming={streaming} />
        )}
      </div>
    </aside>
  )
}
