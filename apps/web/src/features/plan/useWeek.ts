import { useCallback, useEffect, useMemo } from "react"
import type { Week } from "../../api/planApi.ts"
import { useRemote } from "../../api/useRemote.ts"
import { withApi } from "../../api/WebApi.ts"
import { useKept } from "../../app/transitions/kept.tsx"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"

const allRecipes = recipeCalls.list("")

/** One week's meals and the Recipes that name them. Mount its view with the week as its key. */
export const useWeek = (week: Week) => {
  const query = useMemo(() => withApi((api) => api.week(week)), [week])
  const kept = useKept()
  // What was shown before is drawn at once and read again.
  const view = useRemote(query, kept?.weeks.get(week))
  const recipes = useRemote(allRecipes, kept?.libraries.get(""))
  useEffect(() => {
    if (view.state._tag === "Ready") kept?.weeks.set(week, view.state.value)
    if (recipes.state._tag === "Ready") kept?.libraries.set("", recipes.state.value)
  }, [kept, week, view.state, recipes.state])
  const { reload: reloadView } = view
  const { reload: reloadRecipes } = recipes
  const retry = useCallback(() => {
    reloadView()
    reloadRecipes()
  }, [reloadView, reloadRecipes])
  return { view, recipes, retry }
}
