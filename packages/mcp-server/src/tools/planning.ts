import { NotFound, type PlanWithSlots } from "@refood/db"
import {
  addDays,
  dateInWords,
  IsoDate,
  mondayOf,
  type DishChange,
  ingredientKey,
  Meal,
  MealSlot,
  MealSlotId,
  MealStateInput,
  maxReservations,
  NamedReservation,
  resolveReservations,
  editedLine,
  listFromPlan,
  MondayDate,
  type PlannedRecipe,
  shopForMeals,
  type RecipeId,
  RecipeId as RecipeIdSchema,
  Servings,
  ShoppingList,
  ShoppingListId,
  type ShoppingListItem,
  ShoppingLineInput,
  ShoppingListItemId,
  ToolCard,
  AggregateVersion,
  Eaters,
  everyone,
  followingServings,
  keptBy,
  sameEaters,
  SharedDishes,
  WeeklyPlan
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { TargetWeekNotEmpty } from "../Errors.ts"
import { revisionLookup } from "../Planning.ts"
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

/** A day of a week as a tool answers it, so that no reader has to work out its date. */
const dayOf = (context: CallContext, weekStart: typeof MondayDate.Type, day: number) => {
  const date = addDays(weekStart, day)
  return { date, when: dateInWords(context.locale, date) }
}

const weekDays = (context: CallContext, weekStart: typeof MondayDate.Type) =>
  [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, ...dayOf(context, weekStart, day) }))

/** The stored slots, each with its date and what it holds of the Pantry by name. */
const datedSlots = (context: CallContext, weekStart: typeof MondayDate.Type, slots: readonly MealSlot[]) =>
  Effect.gen(function* () {
    const pantry = slots.some((slot) => slot.reserved.length > 0) ? yield* context.repositories.pantry.list : []
    const names = new Map(pantry.map((item) => [item.id, item.name]))
    return yield* Effect.forEach(slots, (slot) =>
      Effect.map(encoded(MealSlot, slot), (stored) =>
        Object.assign({}, stored, dayOf(context, weekStart, slot.day), {
          // An item eaten whole is gone, and has no name to give.
          reserved: slot.reserved.map(({ amount, pantryItemId }) => ({
            name: names.get(pantryItemId) ?? null,
            amount
          }))
        })
      )
    )
  })

const MarkMealSlot = Schema.Struct({
  weekStart: MondayDate,
  slotId: MealSlotId,
  state: Schema.NullOr(MealStateInput),
  eaten: Schema.NullOr(Schema.Boolean),
  reserve: Schema.NullOr(Schema.Array(NamedReservation).check(Schema.isMaxLength(maxReservations)))
})

const decodeMark = Schema.decodeUnknownOption(MarkMealSlot)

/** Saying whether a meal was eaten takes its set-aside food out of the Pantry, or puts it back. */
const movesPantryFood = (input: unknown): boolean => Option.exists(decodeMark(input), ({ eaten }) => eaten !== null)

/** Whether a slot's finishing steps or reheating note were written from outside content. */
const saysOutsideWords = ({ state }: MealSlot): boolean => {
  switch (state._tag) {
    case "Uncooked":
      return false
    case "Prepped":
      return state.origin === "outside"
    case "Cooked":
      return state.origin === "outside" && Option.isSome(state.reheat)
  }
}

/** An answer that shows `slots`, which marks the turn when one of them holds outside words. */
const showing = (slots: readonly MealSlot[], data: Schema.Json, ...cards: readonly ToolCard[]) =>
  slots.some(saysOutsideWords) ? untrusted(data, ...cards) : trusted(data, ...cards)

/** The dishes a week card shows, each as one change to tell the Member; of one place only, when named. */
const dishAt = (
  card: ToolCard,
  kind: DishChange["kind"],
  place?: Pick<MealSlot, "day" | "meal">
): readonly DishChange[] =>
  card._tag !== "WeeklyPlan"
    ? []
    : card.slots.flatMap((slot) =>
        (place === undefined || (slot.day === place.day && slot.meal === place.meal)) && Option.isSome(slot.recipe)
          ? [{ kind, dish: slot.recipe.value.title, date: Option.some(addDays(card.weekStart, slot.day)) }]
          : []
      )

/**
 * What the meals planned from `from` to `to`, both days included, need, at the servings planned.
 */
export const plannedNeeds = (context: CallContext, from: typeof IsoDate.Type, to: typeof IsoDate.Type) =>
  Effect.gen(function* () {
    const weeks: (typeof MondayDate.Type)[] = []
    for (let week = mondayOf(from); week <= to; week = MondayDate.make(addDays(week, 7))) {
      weeks.push(week)
    }
    const planned = yield* Effect.forEach(weeks, (weekStart) =>
      Effect.map(context.repositories.plans.forWeek(weekStart), (found) =>
        Option.match(found, {
          onNone: () => [],
          onSome: ({ slots }) =>
            slots.filter((slot) => {
              const date = addDays(weekStart, slot.day)
              return date >= from && date <= to
            })
        })
      )
    )
    return yield* shoppingFor(context, planned.flat())
  })

/** What `slots` need shopped for, and the Pantry as they may draw on it (`shopForMeals`). */
const shoppingFor = (context: CallContext, slots: readonly MealSlot[]) =>
  Effect.gen(function* () {
    const recipes = yield* recipesOf(
      context,
      slots.flatMap((slot) => Option.toArray(slot.recipeId))
    )
    return shopForMeals(
      slots,
      (id) => Option.fromNullishOr(recipes.get(id)),
      yield* revisionLookup(context.repositories.recipes, slots),
      yield* context.repositories.pantry.list,
      yield* context.repositories.plans.holds
    )
  })

const listCard = (list: ShoppingList) => ToolCard.cases.ShoppingList.make({ listId: list.id, items: list.items })

export const planningTools = [
  defineTool({
    name: "get_weekly_plan",
    description: "The WeeklyPlan starting on a Monday, its days with their dates, its MealSlots and ShoppingList.",
    input: Schema.Struct({ weekStart: MondayDate }),
    scopes: ["plan:read"],
    readOnly: true,
    run: ({ weekStart }, context) =>
      Effect.gen(function* () {
        const found = yield* context.repositories.plans.forWeek(weekStart)
        if (Option.isNone(found)) {
          return trusted({
            plan: null,
            days: weekDays(context, weekStart),
            slots: [],
            shoppingList: null,
            note: "Nothing is planned this week. If the Member only asked to see it, say so and offer to plan it."
          })
        }
        const list = yield* context.repositories.lists.forPlan(found.value.plan.id)
        const data = {
          plan: yield* encoded(WeeklyPlan, found.value.plan),
          days: weekDays(context, weekStart),
          slots: yield* datedSlots(context, weekStart, found.value.slots),
          shoppingList: yield* encoded(Schema.OptionFromNullOr(ShoppingList), list),
          ...(Option.isSome(list)
            ? {}
            : {
                note: "This week has no shopping list. Do not make one unless the Member asks for it: say there is none and offer."
              })
        }
        const cards = [
          yield* weekCard(context, weekStart, found.value.slots),
          ...Option.toArray(Option.map(list, listCard))
        ]
        // Shopping lines are ingredient names, which may come from imported Recipes.
        return Option.isSome(list) ? untrusted(data, ...cards) : showing(found.value.slots, data, ...cards)
      })
  }),
  defineTool({
    name: "set_meal_slot",
    description:
      "Puts a Recipe in one meal of one day (0 is Monday), creating the week's plan if needed. A meal can hold several dishes, each for everyone or for some Members only (`forMemberIds`, ids from get_household_context; left out, for everyone). This sets the meal's dish for those same people. Servings usually equal the number of people the dish is for. When some Members get a dish in a meal that has a dish for everyone, `shared` says whether they have it instead of the shared one (`instead`, the default, which gives the shared dish to everyone else) or in addition (`alongside`); ask the Member when their words leave it open.",
    input: Schema.Struct({
      weekStart: MondayDate,
      day: Day,
      meal: Meal,
      recipeId: Schema.NullOr(RecipeIdSchema),
      servings: Servings,
      forMemberIds: Schema.optionalKey(Eaters.cases.Members.fields.memberIds),
      shared: Schema.optionalKey(SharedDishes)
    }),
    scopes: ["plan:write"],
    readOnly: false,
    proposable: true,
    risk: "mayDestroy",
    run: ({ weekStart, day, meal, recipeId, servings, forMemberIds, shared }, context) =>
      Effect.gen(function* () {
        const { plan, slots } = yield* ensurePlan(context, weekStart)
        const eatenBy = forMemberIds === undefined ? everyone : Eaters.cases.Members.make({ memberIds: forMemberIds })
        const input = { day, meal, recipeId: Option.fromNullOr(recipeId), servings, eatenBy }
        const before = yield* weekCard(context, weekStart, slots)
        const existing = slots.find(
          (slot) => slot.day === day && slot.meal === meal && sameEaters(slot.eatenBy, eatenBy)
        )
        // Emptying a slot, or putting another Recipe in it, drops a planned meal.
        if (existing !== undefined && Option.isSome(existing.recipeId) && existing.recipeId.value !== recipeId) {
          yield* context.authorize([], "destructive")
        }
        const slot = yield* context.change(
          existing === undefined
            ? context.repositories.plans.addSlot(plan.id, input)
            : context.repositories.plans.updateSlot(existing.id, existing.version, input)
        )
        if (eatenBy._tag === "Members" && (shared ?? "instead") === "instead") {
          const { members } = yield* context.repositories.household
          const rest = keptBy(
            eatenBy,
            members.map((member) => member.id)
          )
          if (Option.isSome(rest)) {
            const others = slots.filter(
              (other) =>
                other.id !== slot.id && other.day === day && other.meal === meal && other.eatenBy._tag === "Everyone"
            )
            yield* Effect.forEach(
              others,
              (other) =>
                context.change(
                  context.repositories.plans.updateSlot(other.id, other.version, {
                    ...other,
                    eatenBy: rest.value,
                    servings: followingServings(other.servings, other.eatenBy, rest.value, members.length)
                  })
                ),
              { concurrency: 1 }
            )
          }
        }
        const card = yield* currentWeekCard(context, weekStart)
        const [dated] = yield* datedSlots(context, weekStart, [slot])
        // What stood there before: nothing makes the new dish an addition.
        const replaced = dishAt(before, "removed", slot)
        return {
          ...showing([slot], dated ?? null, card),
          changes: recipeId === null ? replaced : dishAt(card, replaced.length === 0 ? "added" : "changed", slot)
        }
      })
  }),
  defineTool({
    name: "mark_meal_slot",
    description:
      "Records how far one dish of a week has come, by its slot id from get_weekly_plan: its state, whether it was eaten, and the Pantry food set aside for it. Prepped takes the finishing steps still to do, whose `uses` count the Recipe's ingredients from 0. Eating takes the set-aside food out of the Pantry. null leaves a part as it is; `reserve` replaces all of it.",
    input: MarkMealSlot,
    scopes: ["plan:write"],
    readOnly: false,
    proposable: true,
    heldAfterPhoto: movesPantryFood,
    run: ({ weekStart, slotId, state, eaten, reserve }, context) =>
      Effect.gen(function* () {
        const { slots } = yield* planFor(context, weekStart)
        const current = yield* Effect.fromOption(
          Option.fromNullishOr(slots.find((slot) => slot.id === slotId)),
          () => new NotFound({ kind: "MealSlot" })
        )
        const reserved =
          reserve === null
            ? undefined
            : yield* Effect.fromResult(resolveReservations(yield* context.repositories.pantry.list, reserve))
        const slot = yield* context.change(
          context.repositories.plans.setProgress(current.id, current.version, {
            ...(state === null ? {} : { state }),
            ...(eaten === null ? {} : { eaten }),
            ...(reserved === undefined ? {} : { reserved })
          })
        )
        const [dated] = yield* datedSlots(context, weekStart, [slot])
        return showing([slot], dated ?? null, yield* currentWeekCard(context, weekStart))
      })
  }),
  defineTool({
    name: "remove_meal_slot",
    description: "Clears one meal of one day.",
    input: Schema.Struct({ weekStart: MondayDate, day: Day, meal: Meal }),
    scopes: ["plan:write"],
    readOnly: false,
    proposable: true,
    risk: "destructive",
    run: ({ weekStart, day, meal }, context) =>
      Effect.gen(function* () {
        const { slots } = yield* planFor(context, weekStart)
        const found = slots.filter((slot) => slot.day === day && slot.meal === meal)
        if (found.length === 0) {
          yield* Effect.fail(new NotFound({ kind: "MealSlot" }))
        }
        const before = yield* weekCard(context, weekStart, slots)
        yield* Effect.forEach(found, (slot) =>
          context.change(context.repositories.plans.removeSlot(slot.id, slot.version))
        )
        return {
          ...trusted(
            { removed: found.map((slot) => slot.id), ...dayOf(context, weekStart, day) },
            yield* currentWeekCard(context, weekStart)
          ),
          changes: dishAt(before, "removed", { day, meal })
        }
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
              servings: slot.servings,
              eatenBy: slot.eatenBy
            })
          )
        )
        const card = yield* currentWeekCard(context, to)
        return { ...trusted(yield* datedSlots(context, to, copied), card), changes: dishAt(card, "added") }
      })
  }),
  defineTool({
    name: "generate_shopping_list",
    description:
      "Builds the week's ShoppingList from its meals, less what is in the Pantry, replacing the earlier one. A line's `home` says what is at home. Only when the Member asks to make or update the list, never to show it.",
    input: Schema.Struct({ weekStart: MondayDate }),
    scopes: ["plan:write"],
    readOnly: false,
    proposable: true,
    risk: "mayDestroy",
    run: ({ weekStart }, context) =>
      Effect.gen(function* () {
        const { plan, slots } = yield* planFor(context, weekStart)
        const { items: needs, missingRecipes, pantry } = yield* shoppingFor(context, slots)
        const existing = yield* context.repositories.lists.forPlan(plan.id)
        // Members' own lines and ticks stay, as when the app regenerates the list.
        const items = listFromPlan(
          Option.match(existing, { onNone: () => [], onSome: (list) => list.items }),
          needs,
          pantry,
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
      items: Schema.Array(ShoppingLineInput).check(Schema.isMaxLength(500))
    }),
    scopes: ["plan:write"],
    readOnly: false,
    proposable: true,
    risk: "mayDestroy",
    run: ({ listId, version, items }, context) =>
      Effect.gen(function* () {
        const current = yield* context.repositories.lists.get(listId)
        if (dropsItems(current.items, items)) {
          yield* context.authorize([], "destructive")
        }
        const before = new Map(current.items.map((item) => [item.id, item]))
        // What the api knows of a line the chef sends back stays with it.
        const lines = items.map((item) => {
          const known = before.get(item.id)
          return known === undefined ? item : editedLine(known, item)
        })
        const list = yield* context.change(context.repositories.lists.setItems(listId, version, lines))
        return untrusted(yield* encoded(ShoppingList, list), listCard(list))
      })
  })
]
