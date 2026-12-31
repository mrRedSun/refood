import type { RecipeId } from "@refood/domain"
import { Check, Icon, ListGroup, ListRow, Search, TextField } from "@refood/ui"
import { useState } from "react"
import type { RecipeSummary } from "../../api/planContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"

/** The Household's Recipes, narrowed by name. */
export const RecipePicker = ({
  recipes,
  selected,
  onSelect
}: {
  readonly recipes: readonly RecipeSummary[]
  readonly selected: RecipeId | undefined
  readonly onSelect: (recipe: RecipeSummary) => void
}) => {
  const { t, locale } = useI18n()
  const [query, setQuery] = useState("")
  const needle = query.trim().toLocaleLowerCase(locale)
  const shown = recipes.filter((recipe) => recipe.content.title.toLocaleLowerCase(locale).includes(needle))
  return (
    <div className="flex flex-col gap-2">
      <TextField
        type="search"
        label={t.plan.searchRecipes}
        labelVisible={false}
        placeholder={t.plan.searchRecipes}
        leadingIcon={Search}
        value={query}
        onValueChange={setQuery}
      />
      {shown.length === 0 ? (
        <p className="py-4 text-center text-callout text-text-muted">{t.plan.noRecipes}</p>
      ) : (
        <div className="max-h-64 overflow-y-auto">
          <ListGroup>
            {shown.map((recipe) => (
              <ListRow
                key={recipe.id}
                title={recipe.content.title}
                trailing={
                  recipe.id === selected ? (
                    <span className="text-accent">
                      <Icon icon={Check} size={18} />
                      <span className="sr-only">{t.plan.recipe}</span>
                    </span>
                  ) : null
                }
                onPress={() => {
                  onSelect(recipe)
                }}
              />
            ))}
          </ListGroup>
        </div>
      )}
    </div>
  )
}
