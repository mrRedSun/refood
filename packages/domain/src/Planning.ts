import { Option } from "effect"
import type { FoodLookup } from "./Foods.ts"
import type { RecipeId } from "./Ids.ts"
import { combine, MacroTotal, type NutritionTotals, servingMacros, zeroTotals } from "./Macros.ts"
import { PositiveQuantity } from "./Quantity.ts"
import type { Ingredient, RecipeContent } from "./Recipe.ts"
import type { Meal, MealSlot } from "./Records.ts"
import { scaleRecipe } from "./Scaling.ts"
import { aggregateShoppingList, type ShoppingNeed } from "./Shopping.ts"

/** What planning needs of a Recipe: its current content and a Member's macro override, if any. */
export interface PlannedRecipe {
  readonly content: RecipeContent
  readonly macroOverride: Option.Option<NutritionTotals>
}

/** Finds a Recipe for a slot. None when it is not in the Household, or was deleted. */
export type RecipeLookup = (id: RecipeId) => Option.Option<PlannedRecipe>

const meals: readonly Meal[] = ["breakfast", "lunch", "dinner", "snack"]

/** Slots in the order a Member reads a week: by day, then by meal. */
const inOrder = (slots: readonly MealSlot[]): readonly MealSlot[] =>
  [...slots].sort((left, right) => left.day - right.day || meals.indexOf(left.meal) - meals.indexOf(right.meal))

/** The ShoppingList a WeeklyPlan needs, with the slots whose Recipe could not be found. */
export interface PlanShopping {
  readonly items: readonly ShoppingNeed[]
  /** Slots that name a Recipe the lookup did not find, so their ingredients are missing. */
  readonly missingRecipes: readonly MealSlot[]
}

/**
 * Every ingredient a week of MealSlots needs, each Recipe scaled to the slot's servings and the
 * lines added up by the ShoppingList rules. A Recipe cooked once for several slots (batch prep)
 * needs the same total as cooking it for each, so batches change nothing here.
 */
export const planShopping = (slots: readonly MealSlot[], recipeOf: RecipeLookup): PlanShopping => {
  const lines: Ingredient[] = []
  const missingRecipes: MealSlot[] = []
  for (const slot of inOrder(slots)) {
    if (Option.isNone(slot.recipeId)) {
      continue
    }
    const recipe = recipeOf(slot.recipeId.value)
    if (Option.isNone(recipe)) {
      missingRecipes.push(slot)
      continue
    }
    lines.push(...scaleRecipe(recipe.value.content, slot.servings).ingredients)
  }
  return { items: aggregateShoppingList(lines), missingRecipes }
}

/** Nutrition for one MealSlot, one day and the whole week. */
export interface PlanMacros {
  readonly slots: ReadonlyMap<MealSlot["id"], MacroTotal>
  /** One total per day, Monday (0) to Sunday (6); a day with no Recipes is a complete zero. */
  readonly days: readonly MacroTotal[]
  readonly week: MacroTotal
}

/**
 * The nutrition a WeeklyPlan serves: each slot's Recipe for the slot's servings (the Recipe's
 * override when it has one), rolled up into days and the week. A slot whose Recipe is missing
 * counts as a partial total naming that Recipe, so no total hides it. These are totals for the
 * whole Household, not per person.
 */
export const planMacros = (slots: readonly MealSlot[], recipeOf: RecipeLookup, foods: FoodLookup): PlanMacros => {
  const bySlot = new Map<MealSlot["id"], MacroTotal>()
  for (const slot of inOrder(slots)) {
    if (Option.isNone(slot.recipeId)) {
      continue
    }
    const recipeId = slot.recipeId.value
    const recipe = recipeOf(recipeId)
    bySlot.set(
      slot.id,
      Option.match(recipe, {
        onNone: () =>
          MacroTotal.cases.Partial.make({ totals: zeroTotals, approximate: false, missing: [`recipe ${recipeId}`] }),
        onSome: ({ content, macroOverride }) =>
          servingMacros(content, macroOverride, foods, PositiveQuantity.make(slot.servings))
      })
    )
  }
  const days = Array.from({ length: 7 }, (_, day) =>
    combine(
      slots
        .filter((slot) => slot.day === day)
        .flatMap((slot) => Option.toArray(Option.fromNullishOr(bySlot.get(slot.id))))
    )
  )
  return { slots: bySlot, days, week: combine(days) }
}

/** One Recipe that a plan cooks for more than one slot, so it can be made once and portioned. */
export interface BatchPrep {
  readonly recipeId: RecipeId
  /** The slots it is portioned into, in week order. The first is when it has to be ready. */
  readonly slots: readonly MealSlot[]
  readonly servings: number
}

/**
 * The batch-prep tray: Recipes the plan uses in two or more slots, with the total servings to
 * cook, ordered by the first slot that needs each.
 */
export const batchPrepTray = (slots: readonly MealSlot[]): readonly BatchPrep[] => {
  const groups = new Map<RecipeId, MealSlot[]>()
  for (const slot of inOrder(slots)) {
    if (Option.isSome(slot.recipeId)) {
      const group = groups.get(slot.recipeId.value)
      if (group === undefined) {
        groups.set(slot.recipeId.value, [slot])
      } else {
        group.push(slot)
      }
    }
  }
  return Array.from(groups, ([recipeId, group]) => ({
    recipeId,
    slots: group,
    servings: group.reduce((sum, slot) => sum + slot.servings, 0)
  })).filter((batch) => batch.slots.length > 1)
}
