import type { StoredRecipe } from "@refood/db"
import { mealsOfDish, type MealPrepView, type RecipeSummary, ToolCard } from "@refood/domain"
import { Option } from "effect"

// The cards tools show in the chat, built from domain values. A client draws them without another
// call, and the model never reads them.

export const recipeCard = (recipe: StoredRecipe): ToolCard =>
  ToolCard.cases.Recipe.make({
    recipeId: recipe.id,
    revisionId: recipe.revisionId,
    content: recipe.content,
    photo: recipe.image
  })

const summary = ({ content, id, image }: StoredRecipe): RecipeSummary => ({
  recipeId: id,
  title: content.title,
  ...(content.description === undefined ? {} : { description: content.description }),
  ...(content.totalMinutes === undefined ? {} : { totalMinutes: content.totalMinutes }),
  servings: content.servings,
  photo: image
})

export const recipeListCards = (recipes: readonly StoredRecipe[]): readonly ToolCard[] =>
  recipes.length === 0 ? [] : [ToolCard.cases.RecipeList.make({ recipes: recipes.map(summary) })]

export const mealPrepCard = ({ mealPrep, meals, storage, timeline }: MealPrepView): ToolCard =>
  ToolCard.cases.MealPrep.make({
    mealPrepId: mealPrep.id,
    title: mealPrep.content.title,
    cookOn: mealPrep.cookOn,
    dishes: mealPrep.content.dishes.map((dish, index) => {
      const own = mealsOfDish(dish)
      return {
        name: dish.name,
        finished: mealPrep.finished.some((entry) => entry.dish === index),
        days: [...new Set(meals.filter(({ slotId }) => own.includes(slotId)).map(({ date }) => date))],
        places: [...new Set(storage.filter((entry) => entry.dish === index).map(({ place }) => place))]
      }
    }),
    handsOnMinutes: timeline.handsOnMinutes,
    totalMinutes: timeline.totalMinutes,
    archived: Option.isSome(mealPrep.archivedAt)
  })
