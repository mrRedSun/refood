import { type DraftEntry, Meal, type WeekDraft } from "@refood/domain"

// A chef's week as its card lays it out: the days that have a dish, each meal in the order of a day.

export interface DraftMeal {
  readonly meal: Meal
  /** Each dish with its place in the draft, which is how the Member leaves it out. */
  readonly dishes: readonly { readonly index: number; readonly entry: DraftEntry }[]
}

export interface DraftDay {
  readonly day: number
  readonly meals: readonly DraftMeal[]
}

/** The draft by day and meal, leaving out the days without a dish. */
export const draftDays = (draft: WeekDraft): readonly DraftDay[] =>
  [0, 1, 2, 3, 4, 5, 6].flatMap((day) => {
    const meals = Meal.literals.flatMap((meal) => {
      const dishes = draft.entries.flatMap((entry, index) =>
        entry.day === day && entry.meal === meal ? [{ index, entry }] : []
      )
      return dishes.length === 0 ? [] : [{ meal, dishes }]
    })
    return meals.length === 0 ? [] : [{ day, meals }]
  })

/** The name a dish goes by on the card. */
export const dishName = (entry: DraftEntry): string => (entry.dish._tag === "Note" ? entry.dish.text : entry.dish.title)
