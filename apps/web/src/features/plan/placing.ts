import { Servings, SlotWrite, type Meal, type MealSlot, type RecipeId } from "@refood/domain"
import { Option } from "effect"

/** What is being put on the week: a Recipe from the picker, or a meal that is already planned. */
export type Carried =
  | {
      readonly _tag: "Recipe"
      readonly recipeId: RecipeId
      readonly title: string
      readonly servings: Servings
    }
  | { readonly _tag: "Slot"; readonly slot: MealSlot; readonly title: string }

/** The change that putting `carried` on a meal of a day makes, or none when it changes nothing. */
export const writeFor = (carried: Carried, day: number, meal: Meal): Option.Option<SlotWrite> => {
  switch (carried._tag) {
    case "Recipe":
      return Option.some(
        SlotWrite.cases.Add.make({
          day,
          meal,
          recipeId: Option.some(carried.recipeId),
          servings: carried.servings
        })
      )
    case "Slot": {
      const { slot } = carried
      return slot.day === day && slot.meal === meal
        ? Option.none()
        : Option.some(
            SlotWrite.cases.Update.make({
              slotId: slot.id,
              version: slot.version,
              day,
              meal,
              recipeId: slot.recipeId,
              servings: slot.servings
            })
          )
    }
  }
}
