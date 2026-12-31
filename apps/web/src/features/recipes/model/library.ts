import { servingTotal, type MacroTotal, type RecipeContent } from "@refood/domain"
import { Option, Schema } from "effect"
import type { RecipeRecord } from "../api/RecipeApi.ts"

export const libraryFilters = ["protein", "light", "quick", "photo"] as const
export const LibraryFilter = Schema.Literals(libraryFilters)
export type LibraryFilter = typeof LibraryFilter.Type

/** Grams of protein per serving from which a Recipe counts as high in protein. */
export const highProteinG = 25
export const lightKcal = 500
export const quickMinutes = 30

/** The minutes the Recipe's step timers add up to, or none when no step has a timer. */
export const timedMinutes = (content: RecipeContent): Option.Option<number> => {
  const seconds = content.steps.reduce((sum, step) => sum + Option.getOrElse(step.timerSeconds, () => 0), 0)
  return seconds === 0 ? Option.none() : Option.some(Math.ceil(seconds / 60))
}

/** Nutrition of one serving, or none when nothing in the Recipe can be counted. */
export const perServing = (content: RecipeContent): Option.Option<MacroTotal> => {
  const total = servingTotal(content)
  return total.totals.kcal === 0 && total._tag === "Partial" ? Option.none() : Option.some(total)
}

/** How many of a Recipe's ingredients its nutrition counts. */
export const countedIngredients = (content: RecipeContent, total: MacroTotal): number =>
  content.ingredients.length - (total._tag === "Partial" ? total.missing.length : 0)

/** Whether fewer than half of the ingredients are counted, so that the total would mislead. */
export const mostlyUncounted = (content: RecipeContent, total: MacroTotal): boolean =>
  countedIngredients(content, total) * 2 < content.ingredients.length

/** Nutrition of one serving, when enough of the Recipe is counted for the figures to mean anything. */
export const knownServing = (content: RecipeContent): Option.Option<MacroTotal> =>
  Option.filter(perServing(content), (total) => !mostlyUncounted(content, total))

/** How long a Recipe takes: its total time, or what its step timers add up to when it states none. */
export const takesMinutes = (content: RecipeContent): Option.Option<number> =>
  Option.orElse(Option.fromUndefinedOr(content.totalMinutes), () => timedMinutes(content))

const passes = (recipe: RecipeRecord, filter: LibraryFilter): boolean => {
  switch (filter) {
    case "protein":
      return Option.exists(knownServing(recipe.content), (total) => total.totals.proteinG >= highProteinG)
    case "light":
      // A partial total is only a floor, so it cannot show that a serving is light.
      return Option.exists(
        knownServing(recipe.content),
        (total) => total._tag === "Complete" && total.totals.kcal < lightKcal
      )
    case "quick":
      return Option.exists(takesMinutes(recipe.content), (minutes) => minutes <= quickMinutes)
    case "photo":
      return Option.isSome(recipe.photo)
  }
}

/** The recipes that pass every selected filter. The search query is the server's job. */
export const filterRecipes = (
  recipes: readonly RecipeRecord[],
  filters: readonly LibraryFilter[]
): readonly RecipeRecord[] => recipes.filter((recipe) => filters.every((filter) => passes(recipe, filter)))

export const toggleFilter = (
  filters: readonly LibraryFilter[],
  filter: LibraryFilter,
  on: boolean
): readonly LibraryFilter[] => (on ? [...filters, filter] : filters.filter((current) => current !== filter))
