import { energyFigure, uncountedLines } from "@refood/domain"
import { BookOpen, Button, Chip, CloudOff, Plus, RecipeCard, RotateCcw, Search, Skeleton } from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useRouter } from "@tanstack/react-router"
import { useKept } from "../../../app/transitions/kept.tsx"
import { leaveFrom, travelMark } from "../../../app/transitions/travel.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useFoods } from "../../foods/Foods.tsx"
import type { RecipeRecord } from "../api/RecipeApi.ts"
import { useMinutesText } from "../parts/Facts.tsx"
import { filterRecipes, libraryFilters, perServing, takesMinutes, type LibraryFilter } from "../model/library.ts"
import { AddRecipeSheet } from "./AddRecipeSheet.tsx"
import { failureText, type ViewFailure } from "./shared.tsx"
import type { Library } from "./useLibrary.ts"

export const Loading = ({ className }: { readonly className: string }) => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className={className}>
      {[0, 1, 2, 3, 4, 5].map((key) => (
        <Skeleton key={key} className="aspect-[4/3] w-full rounded-sheet" />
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

/** What a library card says under the title: how long and the calories of a serving, then what they leave out. */
const useDetails = () => {
  const { t, locale } = useI18n()
  const minutes = useMinutesText()
  const foods = useFoods()
  return (recipe: RecipeRecord): { readonly details: readonly string[]; readonly note: string | undefined } => {
    const serving = perServing(recipe.content, foods)
    const energy = Option.flatMap(serving, (total) => energyFigure(locale, total))
    const missing = Option.match(serving, { onNone: () => 0, onSome: uncountedLines })
    return {
      details: [
        ...Option.match(takesMinutes(recipe.content), { onNone: () => [], onSome: (value) => [minutes(value)] }),
        ...Option.match(energy, {
          onNone: () => [],
          onSome: (figure) => [`${figure} ${t.kitchen.facts.kcalPerPerson}`]
        })
      ],
      note: missing === 0 ? undefined : t.kitchen.facts.notCounted(missing)
    }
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
  const foods = useFoods()
  const { t } = useI18n()
  const words = t.kitchen.library
  const details = useDetails()
  const router = useRouter()
  const kept = useKept()
  const { state } = library
  switch (state._tag) {
    case "Loading":
      return <Loading className={className} />
    case "Failed":
      return <Failed failure={state.error} onRetry={library.reload} />
    case "Ready": {
      const shown = filterRecipes(state.value, library.filters, foods)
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
            <li
              key={recipe.id}
              data-travel={travelMark(recipe.id)}
              onClickCapture={(event) => {
                leaveFrom(recipe.id, router.state.location.href, event.currentTarget)
                kept?.previews.set(recipe.id, { content: recipe.content, photo: recipe.photo })
              }}
            >
              <RecipeCard
                title={recipe.content.title}
                {...details(recipe)}
                thumbnail={Option.match(recipe.photo, {
                  onNone: () => ({ kind: "art" as const }),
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
