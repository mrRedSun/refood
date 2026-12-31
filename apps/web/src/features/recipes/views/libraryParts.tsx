import { BookOpen, Button, Chip, ChefHat, CloudOff, Plus, RecipeCard, RotateCcw, Search, Skeleton } from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import type { RecipeRecord } from "../api/RecipeApi.ts"
import { filterRecipes, libraryFilters, perServing, timedMinutes, type LibraryFilter } from "../model/library.ts"
import { AddRecipeSheet } from "./AddRecipeSheet.tsx"
import { failureText, type ViewFailure } from "./shared.tsx"
import type { Library } from "./useLibrary.ts"

export const Loading = ({ className }: { readonly className: string }) => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className={className}>
      {[0, 1, 2, 3, 4, 5].map((key) => (
        <Skeleton key={key} className="aspect-[4/3] w-full rounded-lg" />
      ))}
    </div>
  )
}

export const Failed = ({ failure, onRetry }: { readonly failure: ViewFailure; readonly onRetry: () => void }) => {
  const { t } = useI18n()
  return (
    <EmptyState
      icon={CloudOff}
      title={t.kitchen.library.failedTitle}
      hint={failureText(t, failure)}
      action={
        <Button variant="secondary" icon={RotateCcw} onClick={onRetry}>
          {t.tryAgain}
        </Button>
      }
    />
  )
}

const useDetails = () => {
  const { t, locale } = useI18n()
  return (recipe: RecipeRecord): readonly string[] => {
    const words = t.kitchen.facts
    const macros = Option.match(perServing(recipe.content), {
      onNone: () => [],
      onSome: ({ _tag, totals }) => {
        const n = (value: number) => formatNumber(locale, Math.round(value))
        // A partial total is a floor, and says so.
        const floor = _tag === "Partial" ? "≥ " : ""
        return [
          `${floor}${n(totals.kcal)} ${words.kcal}`,
          // Each letter stays on the line of its number.
          [
            `${words.proteinShort}\u00a0${n(totals.proteinG)}`,
            `${words.fatShort}\u00a0${n(totals.fatG)}`,
            `${words.carbsShort}\u00a0${n(totals.carbsG)}`
          ].join(" ")
        ]
      }
    })
    const time = Option.match(timedMinutes(recipe.content), {
      onNone: () => [],
      onSome: (minutes) => [words.timed(minutes)]
    })
    return [...macros, ...time]
  }
}

export const FilterChips = ({ library, className }: { readonly library: Library; readonly className: string }) => {
  const { t } = useI18n()
  const words = t.kitchen.library
  const labels: Readonly<Record<LibraryFilter, string>> = {
    protein: words.filterProtein,
    light: words.filterLight,
    quick: words.filterQuick,
    photo: words.filterPhoto
  }
  return (
    <div role="group" aria-label={words.filtersLabel} className={className}>
      {libraryFilters.map((filter) => (
        <Chip
          key={filter}
          label={labels[filter]}
          selected={library.filters.includes(filter)}
          onToggle={(on) => {
            library.toggle(filter, on)
          }}
        />
      ))}
    </div>
  )
}

/** The Recipes in a grid, or why there are none. */
export const LibraryBody = ({ library, className }: { readonly library: Library; readonly className: string }) => {
  const { t } = useI18n()
  const words = t.kitchen.library
  const details = useDetails()
  const { state } = library
  switch (state._tag) {
    case "Loading":
      return <Loading className={className} />
    case "Failed":
      return <Failed failure={state.error} onRetry={library.reload} />
    case "Ready": {
      const shown = filterRecipes(state.value, library.filters)
      if (shown.length === 0) {
        return library.narrowed ? (
          <EmptyState
            icon={Search}
            title={words.noMatchTitle}
            hint={words.noMatchHint}
            action={
              <Button variant="secondary" onClick={library.clear}>
                {words.clearFilters}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={BookOpen}
            title={t.recipes.emptyTitle}
            hint={t.recipes.emptyHint}
            action={
              <Button
                variant="secondary"
                icon={Plus}
                onClick={() => {
                  library.setAdding(true)
                }}
              >
                {words.emptyAction}
              </Button>
            }
          />
        )
      }
      return (
        <motion.ul layout className={className}>
          {shown.map((recipe) => (
            <li key={recipe.id}>
              <RecipeCard
                title={recipe.content.title}
                details={details(recipe)}
                thumbnail={Option.match(recipe.photo, {
                  onNone: () => ({ kind: "glyph" as const, icon: ChefHat }),
                  onSome: (photo) => ({ kind: "photo" as const, src: photo.thumbnailUrl })
                })}
                onOpen={() => {
                  library.onOpen(recipe.id)
                }}
              />
            </li>
          ))}
        </motion.ul>
      )
    }
  }
}

export const LibraryAdd = ({ library }: { readonly library: Library }) => (
  <AddRecipeSheet
    open={library.adding}
    job={Option.fromUndefinedOr(library.job)}
    onClose={() => {
      library.setAdding(false)
    }}
    onJob={(job) => {
      library.follow(Option.getOrUndefined(job))
    }}
    onDone={library.done}
  />
)
