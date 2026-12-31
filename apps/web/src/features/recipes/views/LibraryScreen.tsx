import type { ImportJobId, RecipeId } from "@refood/domain"
import {
  Button,
  Chip,
  ChefHat,
  CloudOff,
  Search,
  Plus,
  RecipeCard,
  RotateCcw,
  Skeleton,
  TextField,
  TopBar,
  IconButton,
  Trash2,
  ArrowLeft,
  BookOpen,
  ListGroup,
  ListRow
} from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useDeferredValue, useMemo, useState } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { useCall } from "../../../api/useCall.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { recipeCalls, type RecipeRecord } from "../api/RecipeApi.ts"
import {
  filterRecipes,
  libraryFilters,
  perServing,
  timedMinutes,
  toggleFilter,
  type LibraryFilter
} from "../model/library.ts"
import { AddRecipeSheet } from "./AddRecipeSheet.tsx"
import { failureText, type ViewFailure } from "./shared.tsx"

export interface LibrarySearch {
  readonly q?: string
  readonly filters?: readonly LibraryFilter[]
  readonly view?: "trash"
  readonly job?: ImportJobId
}

export interface LibraryScreenProps {
  readonly search: LibrarySearch
  readonly onSearch: (search: LibrarySearch) => void
  readonly onOpen: (id: RecipeId) => void
}

const Loading = () => {
  const { t } = useI18n()
  return (
    <div
      role="status"
      aria-label={t.loading}
      className="grid grid-cols-2 gap-4 px-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6"
    >
      {[0, 1, 2, 3].map((key) => (
        <Skeleton key={key} className="aspect-[4/3] w-full rounded-lg" />
      ))}
    </div>
  )
}

const Failed = ({ failure, onRetry }: { readonly failure: ViewFailure; readonly onRetry: () => void }) => {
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

const Trash = ({ onBack }: { readonly onBack: () => void }) => {
  const { t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const deleted = useRemote(recipeCalls.listDeleted)
  const words = t.kitchen.library

  const restore = (recipe: RecipeRecord) => {
    void call(recipeCalls.undelete(recipe.id, recipe.version)).then((outcome) => {
      if (outcome._tag === "Ok") {
        notify(words.restored)
        deleted.reload()
      } else if (outcome._tag === "Err") {
        notify(failureText(t, outcome.error))
        deleted.reload()
      }
    })
  }

  const body = () => {
    switch (deleted.state._tag) {
      case "Loading":
        return <Loading />
      case "Failed":
        return <Failed failure={deleted.state.error} onRetry={deleted.reload} />
      case "Ready":
        return deleted.state.value.length === 0 ? (
          <EmptyState icon={Trash2} title={words.trashEmptyTitle} hint={words.trashEmptyHint} />
        ) : (
          <ListGroup className="px-4">
            {deleted.state.value.map((recipe) => (
              <ListRow
                key={recipe.id}
                title={recipe.content.title}
                trailing={
                  <Button
                    variant="secondary"
                    aria-label={words.restoreNamed(recipe.content.title)}
                    onClick={() => {
                      restore(recipe)
                    }}
                  >
                    {words.restore}
                  </Button>
                }
              />
            ))}
          </ListGroup>
        )
    }
  }

  return (
    <div>
      <TopBar
        title={words.trashTitle}
        leading={<IconButton icon={ArrowLeft} label={t.kitchen.recipe.back} onClick={onBack} />}
      />
      {body()}
    </div>
  )
}

const Library = ({ search, onSearch, onOpen }: LibraryScreenProps) => {
  const { t } = useI18n()
  const words = t.kitchen.library
  const details = useDetails()
  // The field holds what is typed and the URL follows, so the cursor never waits for the router.
  const [query, setQuery] = useState(search.q ?? "")
  const deferred = useDeferredValue(query.trim())
  const request = useMemo(() => recipeCalls.list(deferred), [deferred])
  const { state, reload } = useRemote(request)
  const filters = search.filters ?? []
  // A job in the URL, after a reload or from a shared link, opens on its progress.
  const [adding, setAdding] = useState(search.job !== undefined)
  const filterLabels: Readonly<Record<LibraryFilter, string>> = {
    protein: words.filterProtein,
    light: words.filterLight,
    quick: words.filterQuick,
    photo: words.filterPhoto
  }
  const narrowed = query.trim() !== "" || filters.length > 0

  const body = () => {
    switch (state._tag) {
      case "Loading":
        return <Loading />
      case "Failed":
        return <Failed failure={state.error} onRetry={reload} />
      case "Ready": {
        const shown = filterRecipes(state.value, filters)
        if (shown.length === 0) {
          return narrowed ? (
            <EmptyState
              icon={Search}
              title={words.noMatchTitle}
              hint={words.noMatchHint}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery("")
                    onSearch({})
                  }}
                >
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
                    setAdding(true)
                  }}
                >
                  {words.emptyAction}
                </Button>
              }
            />
          )
        }
        return (
          <motion.ul
            layout
            className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 pb-8 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6"
          >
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
                    onOpen(recipe.id)
                  }}
                />
              </li>
            ))}
          </motion.ul>
        )
      }
    }
  }

  return (
    <div>
      <TopBar
        large
        title={t.recipes.title}
        trailing={
          <>
            <IconButton
              icon={Trash2}
              label={words.trash}
              onClick={() => {
                onSearch({ view: "trash" })
              }}
            />
            <IconButton
              icon={Plus}
              label={words.add}
              variant="primary"
              onClick={() => {
                setAdding(true)
              }}
            />
          </>
        }
      />
      <div className="flex flex-col gap-3 pb-4">
        <div className="px-4">
          <TextField
            type="search"
            label={words.searchLabel}
            labelVisible={false}
            placeholder={words.searchLabel}
            leadingIcon={Search}
            maxLength={200}
            value={query}
            onValueChange={(q) => {
              setQuery(q)
              onSearch({ ...search, q })
            }}
          />
        </div>
        <div
          role="group"
          aria-label={words.filtersLabel}
          className="flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]"
        >
          {libraryFilters.map((filter) => (
            <Chip
              key={filter}
              label={filterLabels[filter]}
              selected={filters.includes(filter)}
              onToggle={(on) => {
                onSearch({ ...search, filters: toggleFilter(filters, filter, on) })
              }}
            />
          ))}
        </div>
        {search.job === undefined || adding ? null : (
          <div className="px-4">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => {
                setAdding(true)
              }}
            >
              {words.resumeImport}
            </Button>
          </div>
        )}
      </div>
      {body()}
      <AddRecipeSheet
        open={adding}
        job={Option.fromUndefinedOr(search.job)}
        onClose={() => {
          setAdding(false)
        }}
        onJob={(job) => {
          const rest: { -readonly [Key in keyof LibrarySearch]: LibrarySearch[Key] } = { ...search }
          delete rest.job
          onSearch(Option.match(job, { onNone: () => rest, onSome: (id) => ({ ...rest, job: id }) }))
        }}
        onDone={(id) => {
          setAdding(false)
          onOpen(id)
        }}
      />
    </div>
  )
}

export const LibraryScreen = (props: LibraryScreenProps) =>
  props.search.view === "trash" ? (
    <Trash
      onBack={() => {
        props.onSearch({})
      }}
    />
  ) : (
    <Library {...props} />
  )
