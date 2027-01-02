import type { NotFound } from "@refood/db"
import {
  ChangeContext,
  type MealPrepRepository,
  type PantryRepository,
  type PlanRepository,
  type RecipeRepository
} from "@refood/db"
import {
  afterPreps,
  batchPrepTray,
  boughtWith,
  prepShopping,
  type RecipeLookup,
  type GenerateList,
  type IsoDate,
  EaterNotFound,
  followingServings,
  keptBy,
  type KitchenNoteId,
  type MemberId,
  Servings,
  type SharedDishes,
  sameEaters,
  slotsEatenBy,
  KitchenNoteNotFound,
  type ItemPatch,
  type MealSlot,
  type MealSlotId,
  acceptedHint,
  boughtChanges,
  type BoughtLines,
  editedLine,
  isBought,
  listFromPlan,
  pantryNameOf,
  type NewItem,
  type PantryChange,
  type PlannedRecipe,
  PlanNotFound,
  planMacros,
  shopForMeals,
  RecipeId,
  type RecipeRevisionId,
  RecipeNotFound,
  RevisionConflict,
  type ShoppingList,
  type ShoppingListId,
  type ShoppingListItem,
  ShoppingItemNotFound,
  ShoppingListFull,
  ShoppingListItemId,
  ShoppingListNotFound,
  SlotNotFound,
  type SlotWrite,
  type SlotProgressWrite,
  type AggregateVersion,
  type WeeklyPlan,
  WeekNotEmpty,
  type WeekView
} from "@refood/domain"
import { Effect, Option } from "effect"
import { randomUUID } from "node:crypto"
import { PlanningStore } from "./PlanningStore.ts"

// The planning calls `apps/api` serves and the MCP tools will offer. Every write needs the ambient
// `ChangeContext`, so it lands in the caller's AgentCheckpoint; `recorded` opens one for a call
// that has no turn of its own.

/** The longest a ShoppingList may grow by hand. */
const maxItems = 500

/** Runs one write as an AgentCheckpoint of its own, so the Member can undo it with one tap. */
export const recorded = <A, E, R>(work: Effect.Effect<A, E, R | ChangeContext>) =>
  Effect.gen(function* () {
    const store = yield* PlanningStore
    return yield* store.atomically(
      Effect.gen(function* () {
        const checkpointId = yield* store.checkpoints.open
        const value = yield* Effect.provideService(work, ChangeContext, {
          checkpoint: Option.some(checkpointId),
          origin: "member"
        })
        yield* Effect.orDie(store.checkpoints.close(checkpointId, Option.none()))
        return { checkpointId, value }
      })
    )
  })

export const pantryItems = Effect.flatMap(PlanningStore, (store) => store.pantry.list)

export const changePantry = (changes: readonly PantryChange[]) =>
  Effect.flatMap(PlanningStore, (store) => store.pantry.apply(changes))

/** The Household's KitchenNotes, the newest first, each with when it was first written. */
export const kitchenNotes = Effect.flatMap(PlanningStore, (store) =>
  Effect.map(store.notes.dated, (notes) => notes.toReversed())
)

/** A note a Member writes in the app. */
export const addKitchenNote = Effect.fn("Planning.addKitchenNote")(function* (text: string) {
  const store = yield* PlanningStore
  return yield* store.notes.create(text)
})

/** A Member's edit of a note, based on the version they read. */
export const editKitchenNote = Effect.fn("Planning.editKitchenNote")(function* (
  id: KitchenNoteId,
  version: AggregateVersion,
  text: string
) {
  const store = yield* PlanningStore
  return yield* store.notes
    .update(id, version, text)
    .pipe(Effect.catchTag("NotFound", () => Effect.fail(new KitchenNoteNotFound())))
})

export const removeKitchenNote = Effect.fn("Planning.removeKitchenNote")(function* (
  id: KitchenNoteId,
  version: AggregateVersion
) {
  const store = yield* PlanningStore
  yield* store.notes.remove(id, version).pipe(Effect.catchTag("NotFound", () => Effect.fail(new KitchenNoteNotFound())))
})

/** Reads the live Recipes the slots name. A deleted or foreign one is left out of the lookup. */
const recipeLookup = Effect.fnUntraced(function* (slots: readonly MealSlot[]) {
  const store = yield* PlanningStore
  const ids = new Set(slots.flatMap((slot) => Option.toArray(slot.recipeId)))
  const found = yield* Effect.forEach(
    ids,
    (id) =>
      Effect.option(store.recipes.get(id)).pipe(
        Effect.map(
          Option.map((recipe): readonly [RecipeId, PlannedRecipe] => [
            id,
            // RecipeRepository stores no macro override yet.
            { content: recipe.content, macroOverride: Option.none() }
          ])
        )
      ),
    { concurrency: 1 }
  )
  const recipes = new Map(found.flatMap((entry) => Option.toArray(entry)))
  return (id: RecipeId) => Option.fromNullishOr(recipes.get(id))
})

/** The content of the revisions that prepped slots' finishing steps were written for. */
export const revisionLookup = Effect.fnUntraced(function* (
  recipes: RecipeRepository["Service"],
  slots: readonly MealSlot[]
) {
  const ids = new Set(slots.flatMap((slot) => (slot.state._tag === "Prepped" ? Option.toArray(slot.recipeId) : [])))
  const histories = yield* Effect.forEach(
    ids,
    (id) => recipes.history(id).pipe(Effect.catchTag("NotFound", () => Effect.succeed([]))),
    { concurrency: 1 }
  )
  const revisions = new Map(histories.flat().map((revision) => [revision.id, revision.content]))
  return (id: RecipeRevisionId) => revisions.get(id) ?? Option.none()
})

/** What shopping reads of a Household. */
interface ShoppingSources {
  readonly plans: Pick<PlanRepository["Service"], "holds">
  readonly preps: Pick<MealPrepRepository["Service"], "active">
  readonly recipes: RecipeRepository["Service"]
  readonly pantry: Pick<PantryRepository["Service"], "list">
}

/**
 * What `slots`, meals of the weeks that start on `weeks`, need shopped for, and the Pantry as they
 * may draw on it. Meals a MealPrep cooks are bought for with it. `extra` says whether what is cooked
 * for no meal counts too.
 */
export const shoppingOf = Effect.fnUntraced(function* (
  sources: ShoppingSources,
  slots: readonly MealSlot[],
  recipeOf: RecipeLookup,
  weeks: readonly IsoDate[],
  extra: boolean
) {
  const preps = (yield* sources.preps.active).map(({ meals, prep }) => prepShopping(prep, meals))
  const left = afterPreps(slots, preps)
  return shopForMeals(
    left,
    recipeOf,
    yield* revisionLookup(sources.recipes, left),
    yield* sources.pantry.list,
    yield* sources.plans.holds,
    boughtWith(preps, slots, weeks, extra)
  )
})

const slotsOf = (week: Option.Option<{ readonly slots: readonly MealSlot[] }>): readonly MealSlot[] =>
  Option.match(week, { onNone: () => [], onSome: ({ slots }) => slots })

export const weekView = Effect.fn("Planning.weekView")(function* (weekStart: IsoDate) {
  const store = yield* PlanningStore
  const week = yield* store.plans.forWeek(weekStart)
  const slots = slotsOf(week)
  const recipeOf = yield* recipeLookup(slots)
  const lines = slots.flatMap((slot) =>
    Option.toArray(Option.flatMap(slot.recipeId, recipeOf)).flatMap(({ content }) => content.ingredients)
  )
  const foods = yield* store.foods.forLines(lines, Option.some(store.actor.householdId))
  const macros = planMacros(slots, recipeOf, foods)
  const { members } = yield* store.household
  const personal = (memberId: MemberId) => planMacros(slotsEatenBy(slots, memberId), recipeOf, foods)
  const own = personal(store.actor.memberId)
  const view: WeekView = {
    weekStart,
    planId: Option.map(week, ({ plan }) => plan.id),
    slots: slots.map((slot) => ({ slot, macros: Option.fromNullishOr(macros.slots.get(slot.id)) })),
    days: own.days,
    week: own.dailyAverage,
    people: members.map((member) => {
      const figures = personal(member.id)
      return {
        memberId: member.id,
        displayName: member.displayName,
        days: figures.days,
        week: figures.dailyAverage
      }
    }),
    batches: batchPrepTray(slots).map((batch) => ({
      recipeId: batch.recipeId,
      slotIds: batch.slots.map((slot) => slot.id),
      servings: batch.servings
    })),
    targets: {
      household: yield* store.targets,
      members: members.flatMap((member) =>
        Option.toArray(member.dailyKcalTarget).map((dailyKcal) => ({
          memberId: member.id,
          displayName: member.displayName,
          dailyKcal
        }))
      )
    }
  }
  return view
})

/** The week's plan, created when the week has none. */
const ensurePlan = Effect.fnUntraced(function* (weekStart: IsoDate) {
  const store = yield* PlanningStore
  const existing = yield* store.plans.forWeek(weekStart)
  if (Option.isSome(existing)) {
    return existing.value.plan
  }
  return yield* store.plans.create(weekStart).pipe(
    // Another write created it first.
    Effect.catchTag("AlreadyExists", () =>
      Effect.flatMap(store.plans.forWeek(weekStart), (week) =>
        Effect.orDie(Effect.map(Effect.fromOption(week), ({ plan }): WeeklyPlan => plan))
      )
    )
  )
})

const slotMissing = (error: NotFound): Effect.Effect<never, RecipeNotFound | SlotNotFound | EaterNotFound> =>
  error.kind === "Recipe"
    ? Effect.fail(new RecipeNotFound())
    : error.kind === "Member"
      ? Effect.fail(new EaterNotFound())
      : Effect.fail(new SlotNotFound())

/**
 * Gives the meal's dishes for everyone to the rest of the Household, when `slot` is for some
 * Members only and has them `instead`. Their servings follow the number of people.
 */
const shareTheRest = Effect.fnUntraced(function* (weekStart: IsoDate, slot: MealSlot, shared: SharedDishes) {
  const store = yield* PlanningStore
  const { members } = yield* store.household
  const rest = keptBy(
    slot.eatenBy,
    members.map((member) => member.id)
  )
  if (shared === "alongside" || Option.isNone(rest)) {
    return []
  }
  const others = slotsOf(yield* store.plans.forWeek(weekStart)).filter(
    (other) =>
      other.id !== slot.id && other.day === slot.day && other.meal === slot.meal && other.eatenBy._tag === "Everyone"
  )
  return yield* Effect.forEach(
    others,
    (other) =>
      store.plans.updateSlot(other.id, other.version, {
        ...other,
        eatenBy: rest.value,
        servings: followingServings(other.servings, other.eatenBy, rest.value, members.length)
      }),
    { concurrency: 1 }
  )
})

/** The slot, only when it is on the caller's plan for that week. */
const slotOfWeek = Effect.fnUntraced(function* (weekStart: IsoDate, slotId: MealSlotId) {
  const store = yield* PlanningStore
  const slot = slotsOf(yield* store.plans.forWeek(weekStart)).find((candidate) => candidate.id === slotId)
  return yield* Effect.fromOption(Option.fromNullishOr(slot), () => new SlotNotFound())
})

export const putSlots = Effect.fn("Planning.putSlots")(function* (weekStart: IsoDate, write: SlotWrite) {
  const store = yield* PlanningStore
  return yield* store.atomically(
    Effect.gen(function* () {
      switch (write._tag) {
        case "Add": {
          const plan = yield* ensurePlan(weekStart)
          const slot = yield* store.plans.addSlot(plan.id, write)
          return [slot, ...(yield* shareTheRest(weekStart, slot, write.shared ?? "instead"))]
        }
        case "Batch": {
          const plan = yield* ensurePlan(weekStart)
          const recipeId = Option.some(write.recipeId)
          return yield* Effect.forEach(
            write.portions,
            (portion) => store.plans.addSlot(plan.id, { ...portion, recipeId }),
            { concurrency: 1 }
          )
        }
        case "Update": {
          const current = yield* slotOfWeek(weekStart, write.slotId)
          const eatenBy = write.eatenBy ?? current.eatenBy
          const { members } = yield* store.household
          // Servings left as they were follow the new number of people, unless set by hand before.
          const servings =
            write.servings === current.servings
              ? followingServings(current.servings, current.eatenBy, eatenBy, members.length)
              : write.servings
          const slot = yield* store.plans.updateSlot(write.slotId, write.version, {
            ...write,
            eatenBy,
            servings: Servings.make(servings)
          })
          const regiven = write.eatenBy !== undefined && !sameEaters(write.eatenBy, current.eatenBy)
          return [slot, ...(regiven ? yield* shareTheRest(weekStart, slot, write.shared ?? "instead") : [])]
        }
      }
    }).pipe(Effect.catchTag("NotFound", slotMissing))
  )
})

/** Says how far a dish of the week has come, and what of the Pantry it holds. */
export const markSlot = Effect.fn("Planning.markSlot")(function* (
  weekStart: IsoDate,
  slotId: MealSlotId,
  { version, ...progress }: SlotProgressWrite
) {
  const store = yield* PlanningStore
  yield* slotOfWeek(weekStart, slotId)
  return yield* store.plans.setProgress(slotId, version, progress).pipe(
    Effect.catchTags({
      NotFound: (error) => Effect.fail(error.kind === "Recipe" ? new RecipeNotFound() : new SlotNotFound()),
      // Marking a meal adds no item to the Pantry and links none to a Recipe.
      PantryFull: Effect.die,
      PantryRecipeNotFound: Effect.die
    })
  )
})

export const removeSlot = Effect.fn("Planning.removeSlot")(function* (
  weekStart: IsoDate,
  slotId: MealSlotId,
  version: AggregateVersion
) {
  const store = yield* PlanningStore
  yield* slotOfWeek(weekStart, slotId)
  yield* store.plans
    .removeSlot(slotId, version)
    .pipe(Effect.catchTag("NotFound", () => Effect.fail(new SlotNotFound())))
})

/** Copies a week's slots into an empty week, leaving out those whose Recipe is gone. */
export const copyWeek = Effect.fn("Planning.copyWeek")(function* (source: IsoDate, target: IsoDate) {
  const store = yield* PlanningStore
  return yield* store.atomically(
    Effect.gen(function* () {
      const slots = slotsOf(yield* store.plans.forWeek(source))
      if (slots.length === 0) {
        yield* Effect.fail(new PlanNotFound())
      }
      const recipeOf = yield* recipeLookup(slots)
      const plan = yield* ensurePlan(target)
      if (slotsOf(yield* store.plans.forWeek(target)).length > 0) {
        yield* Effect.fail(new WeekNotEmpty())
      }
      const gone = (slot: MealSlot) => Option.isSome(slot.recipeId) && Option.isNone(recipeOf(slot.recipeId.value))
      const copied = yield* Effect.forEach(
        slots.filter((slot) => !gone(slot)),
        (slot) => store.plans.addSlot(plan.id, slot),
        { concurrency: 1 }
      )
      return { slots: copied, skipped: slots.filter(gone).map((slot) => slot.id) }
    }).pipe(Effect.catchTag("NotFound", () => Effect.fail(new RecipeNotFound())))
  )
})

const newItemId = Effect.sync(() => ShoppingListItemId.make(randomUUID()))

/**
 * Shops for the chosen part of a week, less what is in the Pantry. The plan's list is regenerated
 * in place when it has one, keeping Members' own lines and ticks.
 */
export const generateList = Effect.fn("Planning.generateList")(function* (request: GenerateList) {
  const store = yield* PlanningStore
  return yield* store.atomically(
    Effect.gen(function* () {
      const week = yield* store.plans.forWeek(request.weekStart)
      const chosen = slotsOf(week).filter(
        (slot) =>
          (request.days === undefined || request.days.includes(slot.day)) &&
          (request.meals === undefined || request.meals.includes(slot.meal))
      )
      const { plan } = yield* Effect.fromOption(
        Option.filter(week, () => chosen.length > 0),
        () => new PlanNotFound()
      )
      const {
        items: needs,
        missingRecipes,
        pantry
      } = yield* shoppingOf(
        store,
        chosen,
        yield* recipeLookup(chosen),
        [request.weekStart],
        request.days === undefined && request.meals === undefined
      )
      const planId = plan.id
      const existing = yield* store.lists.forPlan(planId)
      const current = Option.match(existing, { onNone: () => [], onSome: (list) => list.items })
      const items = listFromPlan(current, needs, pantry, yield* Effect.forEach(needs, () => newItemId))
      const list = yield* Option.match(existing, {
        onNone: () => store.lists.create(Option.some(planId), items),
        onSome: (found) => store.lists.setItems(found.id, found.version, items)
      })
      return { list, missingRecipes: missingRecipes.map((slot) => slot.id) }
    }).pipe(Effect.catchTag("NotFound", () => Effect.fail(new PlanNotFound())))
  )
})

export const currentList = Effect.gen(function* () {
  const store = yield* PlanningStore
  return yield* Effect.flatMap(store.lists.latest, (list) => Effect.fromOption(list, () => new ShoppingListNotFound()))
})

export const readList = Effect.fnUntraced(function* (id: ShoppingListId) {
  const store = yield* PlanningStore
  return yield* store.lists.get(id).pipe(Effect.catchTag("NotFound", () => Effect.fail(new ShoppingListNotFound())))
})

/** The list, only when `version` is still its current one. */
export const readListAt = Effect.fnUntraced(function* (id: ShoppingListId, version: AggregateVersion) {
  const list = yield* readList(id)
  if (list.version !== version) {
    yield* Effect.fail(new RevisionConflict({ kind: "ShoppingList", current: list.version }))
  }
  return list
})

const saveItems = Effect.fnUntraced(function* (list: ShoppingList, items: readonly ShoppingListItem[]) {
  const store = yield* PlanningStore
  return yield* store.lists
    .setItems(list.id, list.version, items)
    .pipe(Effect.catchTag("NotFound", () => Effect.fail(new ShoppingListNotFound())))
})

export const addItem = Effect.fn("Planning.addItem")(function* (id: ShoppingListId, item: NewItem) {
  const list = yield* readListAt(id, item.version)
  if (list.items.length >= maxItems) {
    yield* Effect.fail(new ShoppingListFull())
  }
  return yield* saveItems(list, [
    ...list.items,
    {
      id: yield* newItemId,
      name: item.name,
      amount: Option.fromNullishOr(item.amount),
      checked: false,
      source: "member"
    }
  ])
})

const listWithItem = Effect.fnUntraced(function* (
  id: ShoppingListId,
  itemId: ShoppingListItem["id"],
  version: AggregateVersion
) {
  const list = yield* readListAt(id, version)
  if (!list.items.some((item) => item.id === itemId)) {
    yield* Effect.fail(new ShoppingItemNotFound())
  }
  return list
})

/** Ticks a line, or edits it. An edited line is the Member's own from then on. */
export const patchItem = Effect.fn("Planning.patchItem")(function* (
  id: ShoppingListId,
  itemId: ShoppingListItem["id"],
  patch: ItemPatch
) {
  const list = yield* listWithItem(id, itemId, patch.version)
  const edit = (item: ShoppingListItem): ShoppingListItem => {
    const next = editedLine(item, {
      id: item.id,
      checked: patch.checked ?? item.checked,
      name: patch.name ?? item.name,
      amount: patch.amount === undefined ? item.amount : Option.fromNullishOr(patch.amount),
      source: patch.name === undefined && patch.amount === undefined ? item.source : "member"
    })
    return patch.acceptHint === undefined ? next : acceptedHint(next)
  }
  return yield* saveItems(
    list,
    list.items.map((item) => (item.id === itemId ? edit(item) : item))
  )
})

/**
 * Puts bought lines into the Pantry and marks them, all or nothing. A line that is not bought, or
 * has gone in already, is left out, so a line goes into the Pantry once.
 */
export const addBought = Effect.fn("Planning.addBought")(function* (id: ShoppingListId, bought: BoughtLines) {
  const store = yield* PlanningStore
  return yield* store.atomically(
    Effect.gen(function* () {
      const list = yield* readListAt(id, bought.version)
      if (bought.lines.some((line) => !list.items.some((item) => item.id === line.itemId))) {
        yield* Effect.fail(new ShoppingItemNotFound())
      }
      const chosen = new Map(bought.lines.map((line) => [line.itemId, line]))
      const adds = list.items.filter(isBought).flatMap((item) => {
        const line = chosen.get(item.id)
        const name = pantryNameOf(item.name)
        if (line === undefined || Option.isNone(name)) {
          return []
        }
        return [{ ...line, name: name.value }]
      })
      if (adds.length === 0) {
        return list
      }
      const added = new Set(adds.map((add) => add.itemId))
      const changes = boughtChanges(adds, yield* store.pantry.list)
      // The list first, then the Pantry: the order undo locks them in.
      const marked = yield* saveItems(
        list,
        list.items.map((item) => (added.has(item.id) ? { ...item, addedToPantry: true as const } : item))
      )
      yield* store.pantry.apply(changes)
      return marked
    }).pipe(
      // An item that moved since it was read is the Member's to try again; none can be missing.
      // A bought line names no Recipe.
      Effect.catchTags({
        PantryItemNotFound: Effect.die,
        PantryUnitMismatch: Effect.die,
        PantryRecipeNotFound: Effect.die
      })
    )
  )
})

export const removeItem = Effect.fn("Planning.removeItem")(function* (
  id: ShoppingListId,
  itemId: ShoppingListItem["id"],
  version: AggregateVersion
) {
  const list = yield* listWithItem(id, itemId, version)
  return yield* saveItems(
    list,
    list.items.filter((item) => item.id !== itemId)
  )
})
