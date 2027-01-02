import {
  type ChatCard,
  type ChatCardId,
  type DraftEntry,
  Eaters,
  everyone,
  Meal,
  maxDraftDishes,
  type MemberId,
  MondayDate,
  type RecipeId,
  replacedSuggestions,
  type ToolCard,
  type WeekDraft
} from "@refood/domain"
import { jsonSchemaOf } from "@refood/mcp-server"
import { Option, Result, Schema } from "effect"
import { modelTool } from "./ModelStep.ts"

// The chat-only tool that puts up a week the chef put together. It saves nothing: the Member leaves
// out what they don't want and takes the rest over with one tap (`WeekDraftStore` in `db`).

export const proposeWeekToolName = "propose_week"

const DraftInput = Schema.Struct({
  weekStart: Schema.String.annotate({ description: "the week's Monday, YYYY-MM-DD" }),
  dishes: Schema.Array(
    Schema.Struct({
      day: Schema.Int.annotate({ description: "0 is Monday, 6 is Sunday" }),
      meal: Meal,
      recipeId: Schema.NullOr(Schema.String).annotate({
        description: "a saved Recipe's id, from a tool result of this chat; else null"
      }),
      cardId: Schema.NullOr(Schema.String).annotate({
        description: "the cardId of a suggestion of this chat, saved or not; else null"
      }),
      text: Schema.NullOr(Schema.String).annotate({
        description: "a dish that needs no Recipe, in a few words, such as leftovers of Monday's pasta; else null"
      }),
      forMemberIds: Schema.NullOr(Schema.Array(Schema.String)).annotate({
        description: "ids from the Household of the Members the dish is for; null for everyone"
      })
    })
  ).annotate({
    description:
      "every dish of the week, each meal's dishes together, each with exactly one of recipeId, cardId or text"
  })
})

export const proposeWeekTool = modelTool({
  name: proposeWeekToolName,
  chatDescription:
    "Shows the Member a week of meals as one card, and saves nothing. Each dish is a saved Recipe, a suggestion of this chat by its cardId, or a short text. The Member leaves out what they don't want and saves the Recipes and fills the week with one tap. Call it again with the whole week to change it; the new card replaces the old one.",
  inputSchema: jsonSchemaOf(DraftInput)
})

/** What the chat knows to put in a week: Recipes its cards showed, its suggestions, the Members. */
export interface DraftKnowledge {
  readonly recipes: ReadonlyMap<string, { readonly recipeId: RecipeId; readonly title: string }>
  readonly suggestions: ReadonlyMap<string, { readonly cardId: ChatCardId; readonly title: string }>
  readonly members: ReadonlyMap<string, MemberId>
}

/**
 * The Recipes and suggestions that cards of a chat show, the latest suggestions only. `looked` are
 * what the turn's reads found, which are shown only if the turn changes nothing.
 */
export const draftKnowledge = (
  cards: readonly ChatCard[],
  looked: readonly ToolCard[],
  members: readonly MemberId[]
): DraftKnowledge => {
  const replaced = replacedSuggestions(cards)
  const recipes = new Map<string, { readonly recipeId: RecipeId; readonly title: string }>()
  const suggestions = new Map<string, { readonly cardId: ChatCardId; readonly title: string }>()
  const recipe = (recipeId: RecipeId, title: string) => recipes.set(String(recipeId), { recipeId, title })
  for (const { id, card } of cards) {
    seen(card, recipe, (title) => {
      if (!replaced.has(id)) suggestions.set(String(id), { cardId: id, title })
    })
  }
  for (const card of looked) seen(card, recipe, () => undefined)
  return { recipes, suggestions, members: new Map(members.map((id) => [String(id), id])) }
}

const seen = (
  card: ToolCard,
  recipe: (recipeId: RecipeId, title: string) => void,
  suggestion: (title: string) => void
): void => {
  switch (card._tag) {
    case "Recipe":
      recipe(card.recipeId, card.content.title)
      return
    case "RecipeList":
      for (const summary of card.recipes) recipe(summary.recipeId, summary.title)
      return
    case "WeeklyPlan":
      for (const slot of card.slots)
        if (Option.isSome(slot.recipe)) recipe(slot.recipe.value.recipeId, slot.recipe.value.title)
      return
    case "Suggestion":
      suggestion(card.content.title)
      if (Option.isSome(card.savedAs)) recipe(card.savedAs.value, card.content.title)
      return
    case "CartChange":
    case "CartNames":
    case "ImportJob":
    case "KitchenNote":
    case "MealPrep":
    case "Pantry":
    case "PantryPhoto":
    case "Products":
    case "Proposal":
    case "ShoppingList":
    case "WeekDraft":
      return
  }
}

const decodeInput = Schema.decodeUnknownResult(DraftInput)
const decodeMonday = Schema.decodeUnknownOption(MondayDate)

/** Why a draft is not shown, said to the model so it can call again. */
export type DraftRefusal =
  | { readonly _tag: "Unreadable" }
  | { readonly _tag: "NotMonday" }
  | { readonly _tag: "Empty" }
  | { readonly _tag: "TooMany" }
  | { readonly _tag: "Dish"; readonly index: number; readonly problem: string }

const nonEmpty = (text: string | null): text is string => text !== null && text.trim() !== ""

/** The model's arguments as the draft a card keeps, with every id checked against the chat. */
export const readWeekDraft = (input: unknown, knows: DraftKnowledge): Result.Result<WeekDraft, DraftRefusal> => {
  const decoded = decodeInput(input)
  if (Result.isFailure(decoded)) return Result.fail({ _tag: "Unreadable" })
  const { weekStart, dishes } = decoded.success
  const monday = decodeMonday(weekStart)
  if (Option.isNone(monday)) return Result.fail({ _tag: "NotMonday" })
  if (dishes.length === 0) return Result.fail({ _tag: "Empty" })
  if (dishes.length > maxDraftDishes) return Result.fail({ _tag: "TooMany" })
  const entries: DraftEntry[] = []
  for (const [index, given] of dishes.entries()) {
    const problem = (text: string) => Result.fail<DraftRefusal>({ _tag: "Dish", index, problem: text })
    if (given.day < 0 || given.day > 6) return problem("day is 0 to 6")
    const named = [given.recipeId, given.cardId, given.text].filter(nonEmpty).length
    if (named !== 1) return problem("give exactly one of recipeId, cardId and text")
    let eatenBy: Eaters = everyone
    if (given.forMemberIds !== null && given.forMemberIds.length > 0) {
      const ids = [...new Set(given.forMemberIds)].map((id) => knows.members.get(id))
      if (ids.some((id) => id === undefined))
        return problem("forMemberIds holds an id that is not a Member of the Household")
      eatenBy = Eaters.cases.Members.make({ memberIds: ids.filter((id) => id !== undefined) })
    }
    const base = { day: given.day, meal: given.meal, eatenBy }
    if (nonEmpty(given.recipeId)) {
      const recipe = knows.recipes.get(given.recipeId.trim())
      if (recipe === undefined)
        return problem("recipeId is no Recipe shown in this chat; find it with list_recipes first")
      entries.push({ ...base, dish: { _tag: "Saved", recipeId: recipe.recipeId, title: recipe.title } })
    } else if (nonEmpty(given.cardId)) {
      const suggestion = knows.suggestions.get(given.cardId.trim())
      if (suggestion === undefined)
        return problem("cardId is no suggestion of this chat that still stands; suggest the dish first")
      entries.push({ ...base, dish: { _tag: "Suggested", cardId: suggestion.cardId, title: suggestion.title } })
    } else if (nonEmpty(given.text)) {
      const text = given.text.trim()
      if (text.length > 120) return problem("text is 120 characters at most")
      entries.push({ ...base, dish: { _tag: "Note", text } })
    }
  }
  return Result.succeed({ weekStart: monday.value, entries })
}

export const weekShown =
  "Shown to the Member as one card of the week. Nothing is saved: they leave out what they don't want, then save the Recipes and fill the week with a tap, and the card asks them about meals that already hold a dish. In one or two sentences say what stands out, with no table and no list of the dishes. To change the week, call propose_week again with the whole week."

export const weekRefusal = (refusal: DraftRefusal): string => {
  switch (refusal._tag) {
    case "Unreadable":
      return "Not shown: the arguments could not be read. Call again with every key, and null for what does not apply."
    case "NotMonday":
      return "Not shown: weekStart must be the week's Monday, YYYY-MM-DD."
    case "Empty":
      return "Not shown: the week has no dish."
    case "TooMany":
      return `Not shown: a week holds at most ${String(maxDraftDishes)} dishes.`
    case "Dish":
      return `Not shown: dish ${String(refusal.index)}: ${refusal.problem}. Call again with the whole week.`
  }
}
