import type { StoredRecipe } from "@refood/db"
import { type RecipeSummary, ToolCard } from "@refood/domain"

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

/** The most Recipes one list card shows. */
const listed = 20

export const recipeListCards = (recipes: readonly StoredRecipe[]): readonly ToolCard[] =>
  recipes.length === 0 ? [] : [ToolCard.cases.RecipeList.make({ recipes: recipes.slice(0, listed).map(summary) })]
