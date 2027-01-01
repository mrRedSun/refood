import { Option } from "effect"
import type { FoodLookup } from "./Foods.ts"
import type { RecipeId } from "./Ids.ts"
import { average, combine, MacroTotal, type NutritionTotals, servingMacros, zeroTotals } from "./Macros.ts"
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

/** What one person eats: for one MealSlot, for one day and on an average day of the week. */
export interface PlanMacros {
  readonly slots: ReadonlyMap<MealSlot["id"], MacroTotal>
  /** One figure per day, Monday (0) to Sunday (6); a day with no Recipes is a complete zero. */
  readonly days: readonly MacroTotal[]
  /** The mean of the days that have a Recipe, so that days not planned yet do not pull it down. */
  readonly dailyAverage: MacroTotal
}

/**
 * The nutrition of a WeeklyPlan per person: one serving of each slot's Recipe (the Recipe's
 * override when it has one), whatever number of servings the slot cooks. A slot whose Recipe is
 * missing counts as a partial figure naming that Recipe, so no figure hides it.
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
        onSome: ({ content, macroOverride }) => servingMacros(content, macroOverride, foods)
      })
    )
  }
  const dishes = Array.from({ length: 7 }, (_, day) =>
    slots
      .filter((slot) => slot.day === day)
      .flatMap((slot) => Option.toArray(Option.fromNullishOr(bySlot.get(slot.id))))
  )
  const days = dishes.map(combine)
  return { slots: bySlot, days, dailyAverage: average(days.filter((_, day) => (dishes[day]?.length ?? 0) > 0)) }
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
