import { useParams, useSearch } from "@tanstack/react-router"
import { Cook, Detail, Library } from "../features/routes.tsx"
import { parseCookSearch, parseLibrarySearch } from "../features/search.ts"

export const RecipesTab = () => <Library search={parseLibrarySearch(useSearch({ strict: false }))} />

export const RecipeTab = () => <Detail recipeId={useParams({ strict: false }).recipeId ?? ""} />

export const CookTab = () => (
  <Cook recipeId={useParams({ strict: false }).recipeId ?? ""} search={parseCookSearch(useSearch({ strict: false }))} />
)
