import { NotFound, type PlanWithSlots } from "@refood/db"
import {
  ingredientKey,
  Meal,
  MealSlot,
  mergeShoppingList,
  MondayDate,
  type PlannedRecipe,
  planShopping,
  type RecipeId,
  RecipeId as RecipeIdSchema,
  Servings,
  ShoppingList,
  ShoppingListId,
  ShoppingListItem,
  ShoppingListItemId,
  ToolCard,
  AggregateVersion,
  WeeklyPlan
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { TargetWeekNotEmpty } from "../Errors.ts"
import { type CallContext, defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const Day = MealSlot.fields.day

/** Whether replacing `current` with `next` drops any line a Member has on the list. */
export const dropsItems = (
  current: readonly Pick<ShoppingListItem, "name">[],
  next: readonly Pick<ShoppingListItem, "name">[]
): boolean => {
  const kept = new Set(next.map((item) => ingredientKey(item.name)))
  return current.some((item) => !kept.has(ingredientKey(item.name)))
}

const planFor = (context: CallContext, weekStart: typeof MondayDate.Type) =>
  Effect.flatMap(context.repositories.plans.forWeek(weekStart), (found) =>
    Effect.fromOption(found, () => new NotFound({ kind: "WeeklyPlan" }))
  )

const ensurePlan = (context: CallContext, weekStart: typeof MondayDate.Type) =>
  Effect.flatMap(
    context.repositories.plans.forWeek(weekStart),
    Option.match({
      onSome: (found) => Effect.succeed<PlanWithSlots>(found),
      onNone: () =>
        context
          .change(context.repositories.plans.create(weekStart))
          .pipe(Effect.map((plan): PlanWithSlots => ({ plan, slots: [] })))
    })
  )

/** The live Recipes the slots name; a deleted one is simply absent. */
const recipesOf = (context: CallContext, ids: readonly RecipeId[]) =>
  Effect.forEach([...new Set(ids)], (id) =>
    context.repositories.recipes.get(id).pipe(
      Effect.map((recipe) => Option.some([id, { content: recipe.content, macroOverride: Option.none() }] as const)),
      Effect.catchTag("NotFound", () => Effect.succeed(Option.none<readonly [RecipeId, PlannedRecipe]>()))
    )
  ).pipe(Effect.map((entries) => new Map(entries.flatMap((entry) => Option.toArray(entry)))))

/** The week as a card shows it: each slot with its Recipe's title, none for a deleted one. */
const weekCard = (context: CallContext, weekStart: typeof MondayDate.Type, slots: PlanWithSlots["slots"]) =>
  Effect.map(
    recipesOf(
      context,
      slots.flatMap((slot) => Option.toArray(slot.recipeId))
    ),
    (recipes) =>
      ToolCard.cases.WeeklyPlan.make({
        weekStart,
        slots: slots.map((slot) => ({
          day: slot.day,
          meal: slot.meal,
          servings: slot.servings,
          recipe: Option.flatMap(slot.recipeId, (recipeId) =>
            Option.map(Option.fromNullishOr(recipes.get(recipeId)), ({ content }) => ({
              recipeId,
              title: content.title
            }))
          )
        }))
      })
  )

/** The week as it stands after a change. */
const currentWeekCard = (context: CallContext, weekStart: typeof MondayDate.Type) =>
  Effect.flatMap(planFor(context, weekStart), ({ slots }) => weekCard(context, weekStart, slots))

const listCard = (list: ShoppingList) => ToolCard.cases.ShoppingList.make({ listId: list.id, items: list.items })

export const planningTools = [
  defineTool({
    name: "get_weekly_plan",
    description: "The WeeklyPlan starting on a Monday, its MealSlots and ShoppingList.",
    input: Schema.Struct({ weekStart: MondayDate }),
    scopes: ["plan:read"],
    readOnly: true,
    run: ({ weekStart }, context) =>
      Effect.gen(function* () {
        const found = yield* context.repositories.plans.forWeek(weekStart)
        if (Option.isNone(found)) {
          return trusted({ plan: null, slots: [], shoppingList: null })
        }
        const list = yield* context.repositories.lists.forPlan(found.value.plan.id)
        const data = {
          plan: yield* encoded(WeeklyPlan, found.value.plan),
          slots: yield* encoded(Schema.Array(MealSlot), found.value.slots),
          shoppingList: yield* encoded(Schema.OptionFromNullOr(ShoppingList), list)
        }
        const cards = [
          yield* weekCard(context, weekStart, found.value.slots),
          ...Option.toArray(Option.map(list, listCard))
        ]
        // Shopping lines are ingredient names, which may come from imported Recipes.
        return Option.isSome(list) ? untrusted(data, ...cards) : trusted(data, ...cards)
      })
  }),
  defineTool({
    name: "set_meal_slot",
    description: "Puts a Recipe in one meal of one day (0 is Monday), creating the week's plan if needed.",
    input: Schema.Struct({
      weekStart: MondayDate,
      day: Day,
      meal: Meal,
      recipeId: Schema.NullOr(RecipeIdSchema),
      servings: Servings
    }),
    scopes: ["plan:write"],
    readOnly: false,
    risk: "mayDestroy",
    run: ({ weekStart, day, meal, recipeId, servings }, context) =>
      Effect.gen(function* () {
        const { plan, slots } = yield* ensurePlan(context, weekStart)
        const input = { day, meal, recipeId: Option.fromNullOr(recipeId), servings }
        const existing = slots.find((slot) => slot.day === day && slot.meal === meal)
        // Emptying a slot, or putting another Recipe in it, drops a planned meal.
        if (existing !== undefined && Option.isSome(existing.recipeId) && existing.recipeId.value !== recipeId) {
          yield* context.authorize([], "destructive")
        }
        const slot = yield* context.change(
          existing === undefined
            ? context.repositories.plans.addSlot(plan.id, input)
            : context.repositories.plans.updateSlot(existing.id, existing.version, input)
        )
        return trusted(yield* encoded(MealSlot, slot), yield* currentWeekCard(context, weekStart))
      })
  }),
  defineTool({
    name: "remove_meal_slot",
    description: "Clears one meal of one day.",
    input: Schema.Struct({ weekStart: MondayDate, day: Day, meal: Meal }),
    scopes: ["plan:write"],
    readOnly: false,
    risk: "destructive",
    run: ({ weekStart, day, meal }, context) =>
      Effect.gen(function* () {
        const { slots } = yield* planFor(context, weekStart)
        const found = slots.filter((slot) => slot.day === day && slot.meal === meal)
        if (found.length === 0) {
          yield* Effect.fail(new NotFound({ kind: "MealSlot" }))
        }
        yield* Effect.forEach(found, (slot) =>
          context.change(context.repositories.plans.removeSlot(slot.id, slot.version))
        )
        return trusted({ removed: found.map((slot) => slot.id) }, yield* currentWeekCard(context, weekStart))
      })
  }),
  defineTool({
    name: "copy_weekly_plan",
    description: "Copies one week's meals into a week that has none.",
    input: Schema.Struct({ from: MondayDate, to: MondayDate }),
    scopes: ["plan:write"],
    readOnly: false,
    run: ({ from, to }, context) =>
      Effect.gen(function* () {
        const source = yield* planFor(context, from)
        const target = yield* ensurePlan(context, to)
        if (target.slots.length > 0) {
          yield* Effect.fail(new TargetWeekNotEmpty())
        }
        // A slot whose Recipe was deleted since is copied empty, so the copy never stops half way.
        const live = yield* recipesOf(
          context,
          source.slots.flatMap((slot) => Option.toArray(slot.recipeId))
        )
        const copied = yield* Effect.forEach(source.slots, (slot) =>
          context.change(
            context.repositories.plans.addSlot(target.plan.id, {
              day: slot.day,
              meal: slot.meal,
              recipeId: Option.filter(slot.recipeId, (id) => live.has(id)),
              servings: slot.servings
            })
          )
        )
        return trusted(yield* encoded(Schema.Array(MealSlot), copied), yield* currentWeekCard(context, to))
      })
  }),
  defineTool({
    name: "generate_shopping_list",
    description: "Builds the week's ShoppingList from its meals, replacing the earlier one.",
    input: Schema.Struct({ weekStart: MondayDate }),
    scopes: ["plan:write"],
    readOnly: false,
    risk: "mayDestroy",
    run: ({ weekStart }, context) =>
      Effect.gen(function* () {
        const { plan, slots } = yield* planFor(context, weekStart)
        const recipes = yield* recipesOf(
          context,
          slots.flatMap((slot) => Option.toArray(slot.recipeId))
        )
        const { items: needs, missingRecipes } = planShopping(slots, (id) => Option.fromNullishOr(recipes.get(id)))
        const existing = yield* context.repositories.lists.forPlan(plan.id)
        // Members' own lines and ticks stay, as when the app regenerates the list.
        const items = mergeShoppingList(
          Option.match(existing, { onNone: () => [], onSome: (list) => list.items }),
          needs,
          yield* Effect.forEach(needs, () => Effect.sync(() => ShoppingListItemId.make(randomUUID())))
        )
        if (Option.isSome(existing) && dropsItems(existing.value.items, items)) {
          yield* context.authorize([], "destructive")
        }
        const list = yield* context.change(
          Option.match(existing, {
            onNone: () => context.repositories.lists.create(Option.some(plan.id), items),
            onSome: (current) => context.repositories.lists.setItems(current.id, current.version, items)
          })
        )
        return untrusted(
          {
            shoppingList: yield* encoded(ShoppingList, list),
            slotsWithMissingRecipes: missingRecipes.map((slot) => slot.id)
          },
          listCard(list)
        )
      })
  }),
  defineTool({
    name: "update_shopping_list_items",
    description: "Replaces the lines of a ShoppingList. Send every line that should remain.",
    input: Schema.Struct({
      listId: ShoppingListId,
      version: AggregateVersion,
      items: Schema.Array(ShoppingListItem).check(Schema.isMaxLength(500))
    }),
    scopes: ["plan:write"],
    readOnly: false,
    risk: "mayDestroy",
    run: ({ listId, version, items }, context) =>
      Effect.gen(function* () {
        const current = yield* context.repositories.lists.get(listId)
        if (dropsItems(current.items, items)) {
          yield* context.authorize([], "destructive")
        }
        const list = yield* context.change(context.repositories.lists.setItems(listId, version, items))
        return untrusted(yield* encoded(ShoppingList, list), listCard(list))
      })
  })
]
