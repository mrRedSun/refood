import { useEffect, useState } from "react"
import { Button, Chip, IconButton, Plus, RecipeCard, Search, Skeleton, TextField, TopBar } from "../../src/index.ts"
import { recipes, type RecipeTag } from "../data.ts"
import type { ScreenProps } from "../shared.tsx"

const filterTags: readonly RecipeTag[] = ["quick", "vegetarian", "batch"]

export const RecipesScreen = ({ t, locale, openRecipe }: ScreenProps) => {
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState<ReadonlySet<RecipeTag>>(new Set())

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setLoading(false)
    }, 450)
    return () => {
      window.clearTimeout(timer)
    }
  }, [])

  const needle = query.trim().toLocaleLowerCase(locale)
  const shown = recipes.filter(
    (recipe) =>
      recipe.title[locale].toLocaleLowerCase(locale).includes(needle) &&
      [...filters].every((tag) => recipe.tags.includes(tag))
  )

  return (
    <div>
      <TopBar large title={t.recipes.title} trailing={<IconButton icon={Plus} label={t.recipes.add} />} />
      <div className="flex flex-col gap-3 px-4 pb-6">
        <TextField
          label={t.recipes.search}
          labelVisible={false}
          placeholder={t.recipes.search}
          leadingIcon={Search}
          type="search"
          value={query}
          onValueChange={setQuery}
        />
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          {filterTags.map((tag) => (
            <Chip
              key={tag}
              label={t.recipes.filters[tag]}
              selected={filters.has(tag)}
              onToggle={(selected) => {
                setFilters((current) => {
                  const next = new Set(current)
                  if (selected) next.add(tag)
                  else next.delete(tag)
                  return next
                })
              }}
            />
          ))}
        </div>

        {loading ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 pt-2" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="flex flex-col gap-2">
                <Skeleton className="aspect-[4/3] w-full rounded-lg" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <p className="text-headline text-text">{t.recipes.empty}</p>
            <p className="text-callout text-text-muted">{t.recipes.emptyHint}</p>
            <Button
              variant="secondary"
              className="mt-3"
              onClick={() => {
                setQuery("")
                setFilters(new Set())
              }}
            >
              {t.recipes.clearFilters}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 pt-2">
            {shown.map((recipe) => (
              <RecipeCard
                key={recipe.id}
                title={recipe.title[locale]}
                thumbnail={{ kind: "glyph", icon: recipe.icon }}
                details={[t.recipes.minutes(recipe.minutes), t.recipes.servings(recipe.servings)]}
                onOpen={() => {
                  openRecipe(recipe.id)
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
