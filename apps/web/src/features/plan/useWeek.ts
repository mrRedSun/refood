import { useCallback, useMemo } from "react"
import type { Week } from "../../api/planApi.ts"
import { useRemote } from "../../api/useRemote.ts"
import { withApi } from "../../api/WebApi.ts"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"

const allRecipes = recipeCalls.list("")

/** One week's meals and the Recipes that name them. Mount its view with the week as its key. */
export const useWeek = (week: Week) => {
  const query = useMemo(() => withApi((api) => api.week(week)), [week])
  const view = useRemote(query)
  const recipes = useRemote(allRecipes)
  const { reload: reloadView } = view
  const { reload: reloadRecipes } = recipes
  const retry = useCallback(() => {
    reloadView()
    reloadRecipes()
  }, [reloadView, reloadRecipes])
  return { view, recipes, retry }
}
