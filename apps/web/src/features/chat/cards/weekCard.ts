import { Meal, type RecipeId, type ToolCard } from "@refood/domain"
import { Option } from "effect"

type Card = Extract<ToolCard, { readonly _tag: "WeeklyPlan" }>

export interface Dish {
  readonly recipeId: RecipeId
  readonly title: string
}

/** One meal of one day: its dishes, none where nothing is planned. */
export interface Place {
  readonly meal: Meal
  readonly dishes: readonly Dish[]
}

export interface WeekTable {
  /** The meals some day has a dish for, in the order of a day. */
  readonly meals: readonly Meal[]
  /** Monday to Sunday, each with a place for every one of `meals`. */
  readonly days: readonly (readonly Place[])[]
  readonly dishes: number
}

const week = [0, 1, 2, 3, 4, 5, 6] as const

/** The week a card carries, as the rows and columns it is drawn in. */
export const weekTable = (slots: Card["slots"]): WeekTable => {
  const planned = slots.flatMap(({ day, meal, recipe }) =>
    Option.toArray(Option.map(recipe, (dish) => ({ day, meal, dish })))
  )
  const meals = Meal.literals.filter((meal) => planned.some((entry) => entry.meal === meal))
  return {
    meals,
    days: week.map((day) =>
      meals.map((meal) => ({
        meal,
        dishes: planned.filter((entry) => entry.day === day && entry.meal === meal).map((entry) => entry.dish)
      }))
    ),
    dishes: planned.length
  }
}
