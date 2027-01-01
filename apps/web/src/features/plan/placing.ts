import { SlotWrite, type Meal, type MealSlot, type RecipeId, type Servings, type SharedDishes } from "@refood/domain"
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

/** The change that alters some of a planned dish and keeps the rest, at the version read. */
export const rewrite = (
  slot: MealSlot,
  change: Partial<Pick<MealSlot, "day" | "meal" | "recipeId" | "servings" | "eatenBy">> & {
    readonly shared?: SharedDishes
  }
): SlotWrite =>
  SlotWrite.cases.Update.make({
    slotId: slot.id,
    version: slot.version,
    day: slot.day,
    meal: slot.meal,
    recipeId: slot.recipeId,
    servings: slot.servings,
    ...change
  })

/** The change that moves a planned dish, or none when it is there already. */
export const moveTo = (slot: MealSlot, day: number, meal: Meal): Option.Option<SlotWrite> =>
  slot.day === day && slot.meal === meal ? Option.none() : Option.some(rewrite(slot, { day, meal }))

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
    case "Slot":
      return moveTo(carried.slot, day, meal)
  }
}
