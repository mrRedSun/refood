import { Schema } from "effect"
import { ServiceCause } from "./Outage.ts"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, RecipeNotFound, SessionAuth } from "./Api.ts"
import { CartDiff, SilpoProductId } from "./Cart.ts"
import { CheckpointNotUndoable, UndoConflict } from "./Checkpoint.ts"
import { RevisionConflict } from "./Errors.ts"
import { HouseholdTarget } from "./Household.ts"
import {
  AgentCheckpointId,
  MealSlotId,
  MemberId,
  RecipeId,
  ShoppingListId,
  ShoppingListItemId,
  WeeklyPlanId
} from "./Ids.ts"
import { NutritionTotals } from "./Macros.ts"
import { maxReservations, MealStateInput, ReservationInput, UnknownIngredient } from "./Meals.ts"
import {
  PantryAmountTooLarge,
  PantryFull,
  PantryItemNotFound,
  PantryPlace,
  PantryStockInput,
  PantryUnitMismatch,
  PantryUnitNotConvertible
} from "./Pantry.ts"
import { PantryAmountNotFree } from "./Reservations.ts"
import { Amount } from "./Quantity.ts"
import { Servings } from "./Recipe.ts"
import { MondayDate } from "./Dates.ts"
import { Eaters, Meal, MealSlot, ShoppingList } from "./Records.ts"
import { AggregateVersion } from "./Version.ts"

/** The week has no plan, or none with a slot in it. */
export class PlanNotFound extends Schema.TaggedError<PlanNotFound>()("PlanNotFound", {}, { httpApiStatus: 404 }) {}

/** No slot of the caller's plan for that week has this id. */
export class SlotNotFound extends Schema.TaggedError<SlotNotFound>()("SlotNotFound", {}, { httpApiStatus: 404 }) {}

/** A Member a slot names is not in the Household, or has left it. */
export class EaterNotFound extends Schema.TaggedError<EaterNotFound>()("EaterNotFound", {}, { httpApiStatus: 404 }) {}

/** A week is copied only into one with no slots, so nothing planned is overwritten. */
export class WeekNotEmpty extends Schema.TaggedError<WeekNotEmpty>()("WeekNotEmpty", {}, { httpApiStatus: 409 }) {}

export class ShoppingListNotFound extends Schema.TaggedError<ShoppingListNotFound>()(
  "ShoppingListNotFound",
  {},
  { httpApiStatus: 404 }
) {}

export class ShoppingItemNotFound extends Schema.TaggedError<ShoppingItemNotFound>()(
  "ShoppingItemNotFound",
  {},
  { httpApiStatus: 404 }
) {}

export class CheckpointNotFound extends Schema.TaggedError<CheckpointNotFound>()(
  "CheckpointNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The list has as many lines as one may have. */
export class ShoppingListFull extends Schema.TaggedError<ShoppingListFull>()(
  "ShoppingListFull",
  {},
  { httpApiStatus: 409 }
) {}

/** The checkpoint closed more than the undo window ago. */
export class UndoExpired extends Schema.TaggedError<UndoExpired>()("UndoExpired", {}, { httpApiStatus: 410 }) {}

/** The Member has no cart they may use: none connected or shared, it must be connected again, or none is started in Silpo. */
export class SilpoCartRefused extends Schema.TaggedError<SilpoCartRefused>()(
  "SilpoCartRefused",
  { reason: Schema.Literals(["NotConnected", "ReauthorizationRequired", "NoActiveCart"]) },
  { httpApiStatus: 409 }
) {}

/** Silpo cannot serve the call now. `failure` says whose side it is on. */
export class SilpoCartDown extends Schema.TaggedError<SilpoCartDown>()(
  "SilpoCartDown",
  { failure: ServiceCause },
  { httpApiStatus: 503 }
) {}

/** A nutrition total, marked partial when something in it is not counted, and approximate when it holds an estimate. */
export const MacroTotalView = Schema.TaggedUnion({
  Complete: { totals: NutritionTotals, approximate: Schema.Boolean },
  Partial: { totals: NutritionTotals, approximate: Schema.Boolean, missing: Schema.Array(Schema.String) }
})

/** One Member's own figures for a week: one serving of each dish they eat, by day and on average. */
export const PersonWeek = Schema.Struct({
  memberId: MemberId,
  displayName: Schema.String,
  days: Schema.Array(MacroTotalView),
  week: MacroTotalView
})
export type PersonWeek = typeof PersonWeek.Type

/**
 * One week: its slots, the Recipes worth cooking once, and the targets to compare with by eye. Every
 * nutrition figure is per person: one serving of each dish that person eats, and `week` is an
 * average day of the week. `days` and `week` are the reading Member's own, and `people` has every
 * Member's. The targets are only those the Household already sees; no body data is part of this.
 */
export const WeekView = Schema.Struct({
  weekStart: MondayDate,
  planId: Schema.OptionFromNullOr(WeeklyPlanId),
  slots: Schema.Array(Schema.Struct({ slot: MealSlot, macros: Schema.OptionFromNullOr(MacroTotalView) })),
  days: Schema.Array(MacroTotalView),
  week: MacroTotalView,
  people: Schema.Array(PersonWeek),
  batches: Schema.Array(Schema.Struct({ recipeId: RecipeId, slotIds: Schema.Array(MealSlotId), servings: Schema.Int })),
  targets: Schema.Struct({
    household: Schema.Array(HouseholdTarget),
    members: Schema.Array(Schema.Struct({ memberId: MemberId, displayName: Schema.String, dailyKcal: Schema.Finite }))
  })
})
export type WeekView = typeof WeekView.Type

/**
 * What becomes of a meal's dishes for everyone when a dish is given to some Members only: they keep
 * them `alongside` it, or have it `instead`, so the shared dishes go to everyone else.
 */
export const SharedDishes = Schema.Literals(["instead", "alongside"])
export type SharedDishes = typeof SharedDishes.Type

const slotFields = {
  day: MealSlot.fields.day,
  meal: Meal,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  servings: Servings,
  /** Everyone when a slot is added without it; left out of a change, it stays as it was. */
  eatenBy: Schema.optionalKey(Eaters),
  /** For a slot for some Members in a meal with a dish for everyone. `instead` when left out. */
  shared: Schema.optionalKey(SharedDishes)
}

/**
 * One change to a week: add a slot, change or move one at the version read, or portion a batch of
 * one Recipe into several slots at once.
 */
export const SlotWrite = Schema.TaggedUnion({
  Add: slotFields,
  Update: { slotId: MealSlotId, version: AggregateVersion, ...slotFields },
  Batch: {
    recipeId: RecipeId,
    portions: Schema.Array(Schema.Struct({ day: MealSlot.fields.day, meal: Meal, servings: Servings })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(28)
    )
  }
})
export type SlotWrite = typeof SlotWrite.Type

/** A write's result with the AgentCheckpoint that undoes it. */
const undoable = { checkpointId: AgentCheckpointId }

const weekParams = { weekStart: MondayDate }

/** What a tap says of how far a meal has come; a part left out stays as it was. */
export const SlotProgressWrite = Schema.Struct({
  version: AggregateVersion,
  state: Schema.optionalKey(MealStateInput),
  /** Eating takes the reserved food out of the Pantry; `false` after that puts it back. */
  eaten: Schema.optionalKey(Schema.Boolean),
  /** All the food set aside for the meal, which replaces what was; empty releases it. */
  reserved: Schema.optionalKey(Schema.Array(ReservationInput).check(Schema.isMaxLength(maxReservations)))
})
export type SlotProgressWrite = typeof SlotProgressWrite.Type

export class PlansGroup extends HttpApiGroup.make("plans")
  .add(
    HttpApiEndpoint.get("week", "/:weekStart", { params: weekParams, success: WeekView, error: HouseholdRequired }),
    HttpApiEndpoint.put("putSlots", "/:weekStart/slots", {
      params: weekParams,
      payload: SlotWrite,
      success: Schema.Struct({ ...undoable, slots: Schema.Array(MealSlot) }),
      error: [HouseholdRequired, SlotNotFound, RecipeNotFound, EaterNotFound, RevisionConflict]
    }),
    HttpApiEndpoint.post("markSlot", "/:weekStart/slots/:slotId/progress", {
      params: { ...weekParams, slotId: MealSlotId },
      payload: SlotProgressWrite,
      success: Schema.Struct({ ...undoable, slot: MealSlot }),
      error: [
        HouseholdRequired,
        SlotNotFound,
        RecipeNotFound,
        RevisionConflict,
        UnknownIngredient,
        PantryItemNotFound,
        PantryUnitMismatch,
        PantryUnitNotConvertible,
        PantryAmountTooLarge,
        PantryAmountNotFree
      ]
    }),
    HttpApiEndpoint.delete("removeSlot", "/:weekStart/slots/:slotId", {
      params: { ...weekParams, slotId: MealSlotId },
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: Schema.Struct(undoable),
      error: [HouseholdRequired, SlotNotFound, RevisionConflict]
    }),
    HttpApiEndpoint.post("copy", "/:weekStart/copy", {
      params: weekParams,
      payload: Schema.Struct({ targetWeekStart: MondayDate }),
      success: Schema.Struct({
        ...undoable,
        slots: Schema.Array(MealSlot),
        /** Source slots left out because their Recipe was deleted. */
        skipped: Schema.Array(MealSlotId)
      }),
      error: [HouseholdRequired, PlanNotFound, WeekNotEmpty, RecipeNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/plans") {}

const listParams = { id: ShoppingListId }
const itemParams = { id: ShoppingListId, itemId: ShoppingListItemId }
const ItemName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200))
const listResult = Schema.Struct({ ...undoable, list: ShoppingList })
const listErrors = [HouseholdRequired, ShoppingListNotFound, RevisionConflict] as const

/** Which part of a week to shop for: every day and meal unless narrowed. */
export const GenerateList = Schema.Struct({
  weekStart: MondayDate,
  days: Schema.optionalKey(Schema.Array(MealSlot.fields.day).check(Schema.isMaxLength(7))),
  meals: Schema.optionalKey(Schema.Array(Meal).check(Schema.isMaxLength(4)))
})
export type GenerateList = typeof GenerateList.Type

export const ItemPatch = Schema.Struct({
  version: AggregateVersion,
  checked: Schema.optionalKey(Schema.Boolean),
  name: Schema.optionalKey(ItemName),
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  /** Takes the hint on the line: the item it names is this food, which ticks the line. */
  acceptHint: Schema.optionalKey(Schema.Literal(true))
})
export type ItemPatch = typeof ItemPatch.Type

export const NewItem = Schema.Struct({ version: AggregateVersion, name: ItemName, amount: Schema.NullOr(Amount) })
export type NewItem = typeof NewItem.Type

/** Bought lines to put into the Pantry, as the Member reviewed them. */
export const BoughtLines = Schema.Struct({
  version: AggregateVersion,
  lines: Schema.Array(
    Schema.Struct({
      itemId: ShoppingListItemId,
      stock: PantryStockInput,
      place: PantryPlace,
      /** The Member chose another place for a food already in the Pantry, so that item moves there. */
      move: Schema.optionalKey(Schema.Literal(true))
    })
  ).check(Schema.isMinLength(1), Schema.isMaxLength(500))
})
export type BoughtLines = typeof BoughtLines.Type

/** A product in Silpo's catalogue as offered for a line. Its text is Silpo's, so it is data. */
export const ProductCandidate = Schema.Struct({
  productId: SilpoProductId,
  title: Schema.String,
  price: Schema.Finite,
  unit: Schema.String,
  inStock: Schema.Boolean,
  slug: Schema.optionalKey(Schema.NonEmptyString),
  displayPrice: Schema.optionalKey(Schema.Finite),
  displayRatio: Schema.optionalKey(Schema.NullOr(Schema.String)),
  weighted: Schema.optionalKey(Schema.Boolean),
  step: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
  stock: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  companyId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  branchId: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type ProductCandidate = typeof ProductCandidate.Type

export const ItemMatch = Schema.Struct({
  itemId: ShoppingListItemId,
  candidates: Schema.Array(ProductCandidate),
  /**
   * The product to add: the best in stock of those judged to be what the line asks for. None when
   * nothing was judged. `substituted` when that is not the first candidate.
   */
  suggestion: Schema.OptionFromNullOr(
    Schema.Struct({
      productId: SilpoProductId,
      quantity: Schema.Finite.check(Schema.isGreaterThan(0)),
      substituted: Schema.Boolean
    })
  ),
  /**
   * Present when the cart's delivery slot has passed, so these prices and stock are for the next
   * possible delivery.
   */
  slotPassed: Schema.optionalKey(Schema.Boolean),
  /**
   * Present when nothing judged the candidates, so they are whatever Silpo's search answered and
   * the Member chooses. Absent, every candidate is the food the line asks for.
   */
  unjudged: Schema.optionalKey(Schema.Boolean),
  /** Present when nothing is bought for the line, such as tap water, so it was not searched for. */
  notShopped: Schema.optionalKey(Schema.Boolean),
  /** What one of the thing weighs, for a line that counts it and a product sold by weight. */
  gramsPerPiece: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0)))
})
export type ItemMatch = typeof ItemMatch.Type

export const CartLine = Schema.Struct({
  itemId: ShoppingListItemId,
  productId: SilpoProductId,
  /** The least the cart should hold of the product (in kg when weighted, in units otherwise). */
  quantity: Schema.Finite.check(Schema.isBetween({ minimum: 0.001, maximum: 1000 })),
  companyId: Schema.optionalKey(Schema.NonEmptyString),
  branchId: Schema.optionalKey(Schema.NonEmptyString)
})
export type CartLine = typeof CartLine.Type

export const CartSyncResult = Schema.Struct({
  /** None when the cart already held what was asked, so there is nothing to undo. */
  checkpointId: Schema.OptionFromNullOr(AgentCheckpointId),
  changed: CartDiff,
  notApplied: Schema.Array(SilpoProductId),
  /** False when the cart could not be read back, so `changed` is what Silpo accepted. */
  verified: Schema.Boolean
})
export type CartSyncResult = typeof CartSyncResult.Type

/** The Household's ShoppingLists, and filling a Silpo cart from one. Nothing here can check out. */
export class ShoppingListsGroup extends HttpApiGroup.make("shoppingLists")
  .add(
    HttpApiEndpoint.post("generate", "/generate", {
      payload: GenerateList,
      success: Schema.Struct({
        ...undoable,
        list: ShoppingList,
        /** Slots whose Recipe was deleted, so their ingredients are missing from the list. */
        missingRecipes: Schema.Array(MealSlotId)
      }),
      error: [HouseholdRequired, PlanNotFound, RevisionConflict]
    }),
    HttpApiEndpoint.get("current", "/current", {
      success: ShoppingList,
      error: [HouseholdRequired, ShoppingListNotFound]
    }),
    HttpApiEndpoint.post("addItem", "/:id/items", {
      params: listParams,
      payload: NewItem,
      success: listResult,
      error: [...listErrors, ShoppingListFull]
    }),
    HttpApiEndpoint.patch("patchItem", "/:id/items/:itemId", {
      params: itemParams,
      payload: ItemPatch,
      success: listResult,
      error: [...listErrors, ShoppingItemNotFound]
    }),
    HttpApiEndpoint.delete("removeItem", "/:id/items/:itemId", {
      params: itemParams,
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: listResult,
      error: [...listErrors, ShoppingItemNotFound]
    }),
    HttpApiEndpoint.post("addBought", "/:id/pantry", {
      params: listParams,
      payload: BoughtLines,
      success: listResult,
      error: [...listErrors, ShoppingItemNotFound, PantryUnitNotConvertible, PantryAmountTooLarge, PantryFull]
    }),
    HttpApiEndpoint.post("match", "/:id/silpo/match", {
      params: listParams,
      success: Schema.Array(ItemMatch),
      error: [HouseholdRequired, ShoppingListNotFound, SilpoCartRefused, SilpoCartDown]
    }),
    HttpApiEndpoint.post("sync", "/:id/silpo/sync", {
      params: listParams,
      payload: Schema.Struct({
        version: AggregateVersion,
        lines: Schema.Array(CartLine).check(Schema.isMinLength(1), Schema.isMaxLength(100))
      }),
      success: CartSyncResult,
      error: [...listErrors, ShoppingItemNotFound, SilpoCartRefused, SilpoCartDown]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/shopping-lists") {}

/** What became of the cart part of an undo. */
export const CartUndo = Schema.TaggedUnion({
  /** `notRestored` includes products the Member changed since, which undo leaves alone. */
  Reversed: { restored: CartDiff, notRestored: Schema.Array(SilpoProductId), verified: Schema.Boolean },
  /** The plan or list was restored, but the cart could not be reached. `changes` were not reversed. */
  NotReversed: { changes: CartDiff }
})
export type CartUndo = typeof CartUndo.Type

export const UndoView = Schema.Struct({
  undoCheckpointId: AgentCheckpointId,
  cart: Schema.OptionFromNullOr(CartUndo)
})
export type UndoView = typeof UndoView.Type

export class CheckpointsGroup extends HttpApiGroup.make("checkpoints")
  .add(
    HttpApiEndpoint.post("undo", "/:id/undo", {
      params: { id: AgentCheckpointId },
      success: UndoView,
      error: [HouseholdRequired, CheckpointNotFound, CheckpointNotUndoable, UndoConflict, UndoExpired]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/checkpoints") {}
