import { Effect, Option } from "effect"
import { useMemo } from "react"
import { useRemote } from "../../api/useRemote.ts"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"
import { addWeeks, weekOf } from "../plan/model/week.ts"
import type { PlannedMeal } from "./model/homeMade.ts"

const nothing = Effect.succeedNone

/**
 * The dishes of this week and the next, which food made at home can be set aside for. Read only when
 * there is such food. `meals` is none until they are read, so nothing is said that may be wrong.
 */
export const useMeals = (wanted: boolean) => {
  const { t } = useI18n()
  const thisWeek = weekOf(new Date())
  const query = useMemo(
    () =>
      wanted
        ? Effect.asSome(
            Effect.all(
              {
                views: Effect.forEach(
                  [thisWeek, addWeeks(thisWeek, 1)],
                  (weekStart) => withApi((api) => Effect.map(api.week(weekStart), (view) => ({ weekStart, view }))),
                  { concurrency: 2 }
                ),
                recipes: recipeCalls.list("")
              },
              { concurrency: 2 }
            )
          )
        : nothing,
    [wanted, thisWeek]
  )
  const { state, reload } = useRemote(query)
  const read = state._tag === "Ready" ? state.value : Option.none()
  const recipes = Option.match(read, { onNone: () => [], onSome: (value) => value.recipes })
  const meals = Option.map(read, ({ views }): readonly PlannedMeal[] =>
    views.flatMap(({ weekStart, view }) =>
      view.slots.flatMap(({ slot }) =>
        Option.match(slot.recipeId, {
          onNone: () => [],
          onSome: (id) => [
            {
              weekStart,
              slot,
              dish: recipes.find((recipe) => recipe.id === id)?.content.title ?? t.plan.unknownRecipe
            }
          ]
        })
      )
    )
  )
  return { meals, recipes, failed: state._tag === "Failed", reload }
}

export type Meals = ReturnType<typeof useMeals>
