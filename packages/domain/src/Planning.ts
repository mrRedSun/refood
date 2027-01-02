import { Option } from "effect"
import type { FoodLookup } from "./Foods.ts"
import type { MemberId, RecipeId, RecipeRevisionId } from "./Ids.ts"
import { average, combine, MacroTotal, type NutritionTotals, servingMacros, zeroTotals } from "./Macros.ts"
import type { Ingredient, RecipeContent, Servings } from "./Recipe.ts"
import type { SharedDishes } from "./PlanningApi.ts"
import { type Eaters, eats, type Meal, type MealSlot } from "./Records.ts"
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

/** Finds the content of one RecipeRevision. None when it cannot be read any more. */
export type RevisionLookup = (id: RecipeRevisionId) => Option.Option<RecipeContent>

/**
 * What finishing a prepped meal still uses: of each ingredient its steps name, the amounts they
 * state, or the whole line once when a use of it states none.
 */
const finishingLines = (
  content: RecipeContent,
  steps: RecipeContent["steps"],
  servings: Servings
): readonly Ingredient[] => {
  const scaled = scaleRecipe({ ...content, steps }, servings)
  const uses = scaled.steps.flatMap((step) => step.uses ?? [])
  return scaled.ingredients.flatMap((ingredient, index) => {
    const own = uses.filter((use) => use.ingredient === index)
    const amounts = own.flatMap((use) => (use.amount === undefined ? [] : [use.amount]))
    if (amounts.length < own.length) {
      return [ingredient]
    }
    // `grams` weighs the whole line, not a part of it.
    return amounts.map((amount) => ({ ...ingredient, amount: Option.some(amount), grams: Option.none() }))
  })
}

/**
 * The ingredient lines one meal still needs at its servings: none for a cooked or eaten one, and for
 * a prepped one only what finishing it uses. No lines at all when its Recipe cannot be read.
 */
export const mealLines = (
  slot: MealSlot,
  recipeOf: RecipeLookup,
  revisionOf: RevisionLookup
): Option.Option<readonly Ingredient[]> => {
  if (Option.isNone(slot.recipeId) || slot.eaten) {
    return Option.some([])
  }
  const recipeId = slot.recipeId.value
  switch (slot.state._tag) {
    case "Cooked":
      return Option.some([])
    case "Uncooked":
      return Option.map(recipeOf(recipeId), ({ content }) => scaleRecipe(content, slot.servings).ingredients)
    case "Prepped": {
      const { revisionId, steps } = slot.state
      return Option.map(
        Option.flatMap(recipeOf(recipeId), () => revisionOf(revisionId)),
        (content) => finishingLines(content, steps, slot.servings)
      )
    }
  }
}

/**
 * Every ingredient a week of MealSlots still needs, the lines added up by the ShoppingList rules. A
 * Recipe cooked once for several slots (batch prep) needs the same total as cooking it for each, so
 * batches change nothing here. `alsoNeeded` are lines that belong to no one meal, as those of a
 * MealPrep.
 */
export const planShopping = (
  slots: readonly MealSlot[],
  recipeOf: RecipeLookup,
  revisionOf: RevisionLookup,
  alsoNeeded: readonly Ingredient[] = []
): PlanShopping => {
  const lines: Ingredient[] = [...alsoNeeded]
  const missingRecipes: MealSlot[] = []
  for (const slot of inOrder(slots)) {
    const needed = mealLines(slot, recipeOf, revisionOf)
    if (Option.isNone(needed)) {
      missingRecipes.push(slot)
      continue
    }
    lines.push(...needed.value)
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

/** The MealSlots a Member eats: those for everyone, and those for them. */
export const slotsEatenBy = (slots: readonly MealSlot[], memberId: MemberId): readonly MealSlot[] =>
  slots.filter((slot) => eats(slot.eatenBy, memberId))

/** How many people Eaters are, in a Household of `householdSize`. */
export const eaterCount = (eaters: Eaters, householdSize: number): number =>
  eaters._tag === "Everyone" ? householdSize : eaters.memberIds.length

/**
 * A slot's servings once its Eaters change. They follow the number of people while they match it,
 * and stay as they are once somebody set them by hand.
 */
export const followingServings = (servings: number, before: Eaters, after: Eaters, householdSize: number): number => {
  const people = eaterCount(after, householdSize)
  return servings === eaterCount(before, householdSize) && people >= 1 ? people : servings
}

/**
 * Who keeps a shared dish when some Members get a dish of their own instead: everyone else in the
 * Household. None when nobody would be left.
 */
export const keptBy = (chosen: Eaters, members: readonly MemberId[]): Option.Option<Eaters> => {
  if (chosen._tag === "Everyone") {
    return Option.none()
  }
  const rest = members.filter((member) => !chosen.memberIds.includes(member))
  return rest.length === 0 ? Option.none() : Option.some({ _tag: "Members", memberIds: rest })
}

/** A MealSlot with the Eaters and servings it is to have. */
export type SlotAsGiven = Omit<MealSlot, "servings"> & { readonly servings: number }

/**
 * The meal's dishes for everyone that go to the rest of the Household once `slot`, for some Members
 * only, is had by them `instead`: each as it becomes, its servings following the number of people.
 * None when it is had `alongside`, or nobody would be left.
 */
export const givenToTheRest = (
  slot: MealSlot,
  slots: readonly MealSlot[],
  members: readonly MemberId[],
  shared: SharedDishes
): readonly SlotAsGiven[] => {
  const rest = keptBy(slot.eatenBy, members)
  if (shared === "alongside" || Option.isNone(rest)) {
    return []
  }
  return slots
    .filter(
      (other) =>
        other.id !== slot.id && other.day === slot.day && other.meal === slot.meal && other.eatenBy._tag === "Everyone"
    )
    .map((other) => ({
      ...other,
      eatenBy: rest.value,
      servings: followingServings(other.servings, other.eatenBy, rest.value, members.length)
    }))
}
