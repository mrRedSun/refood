// A mirror of `PlanningApi.ts` in packages/domain as pull request #53 declares it. Delete it when
// #53 merges and derive the client from `RefoodApi` alone.
import {
  AgentCheckpointId,
  AggregateVersion,
  Amount,
  CartDiff,
  CheckpointNotUndoable,
  HouseholdRequired,
  HouseholdTarget,
  Meal,
  MealSlot,
  MealSlotId,
  MemberId,
  MondayDate,
  NutritionTotals,
  PositiveQuantity,
  RecipeContent,
  RecipeId,
  RevisionConflict,
  Servings,
  SessionAuth,
  ShoppingListId,
  SilpoProductId,
  UndoConflict,
  Unit,
  WeeklyPlanId
} from "@refood/domain"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

export class PlanNotFound extends Schema.TaggedError<PlanNotFound>()("PlanNotFound", {}, { httpApiStatus: 404 }) {}
export class SlotNotFound extends Schema.TaggedError<SlotNotFound>()("SlotNotFound", {}, { httpApiStatus: 404 }) {}
export class WeekNotEmpty extends Schema.TaggedError<WeekNotEmpty>()("WeekNotEmpty", {}, { httpApiStatus: 409 }) {}
export class RecipeNotFound extends Schema.TaggedError<RecipeNotFound>()(
  "RecipeNotFound",
  {},
  { httpApiStatus: 404 }
) {}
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
export class ShoppingListFull extends Schema.TaggedError<ShoppingListFull>()(
  "ShoppingListFull",
  {},
  { httpApiStatus: 409 }
) {}
export class CheckpointNotFound extends Schema.TaggedError<CheckpointNotFound>()(
  "CheckpointNotFound",
  {},
  { httpApiStatus: 404 }
) {}
export class UndoExpired extends Schema.TaggedError<UndoExpired>()("UndoExpired", {}, { httpApiStatus: 410 }) {}
export class SilpoCartRefused extends Schema.TaggedError<SilpoCartRefused>()(
  "SilpoCartRefused",
  { reason: Schema.Literals(["NotConnected", "ReauthorizationRequired"]) },
  { httpApiStatus: 409 }
) {}
export class SilpoCartDown extends Schema.TaggedError<SilpoCartDown>()(
  "SilpoCartDown",
  { reason: Schema.Literals(["ToolUnavailable", "Unreachable"]) },
  { httpApiStatus: 503 }
) {}

/** A date that starts a week. */
export type Week = typeof MondayDate.Type

const conflict = RevisionConflict.pipe(HttpApiSchema.status(409))

export const ShoppingListItemId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ShoppingListItemId"))
export type ShoppingListItemId = typeof ShoppingListItemId.Type

export const ShoppingListItem = Schema.Struct({
  id: ShoppingListItemId,
  name: Schema.NonEmptyString,
  amount: Schema.OptionFromNullOr(Schema.Struct({ quantity: PositiveQuantity, unit: Unit })),
  checked: Schema.Boolean,
  source: Schema.Literals(["plan", "member"])
})
export type ShoppingListItem = typeof ShoppingListItem.Type

export const ShoppingList = Schema.Struct({
  id: ShoppingListId,
  weeklyPlanId: Schema.OptionFromNullOr(WeeklyPlanId),
  items: Schema.Array(ShoppingListItem),
  version: AggregateVersion
})
export type ShoppingList = typeof ShoppingList.Type

export const MacroTotalView = Schema.TaggedUnion({
  Complete: { totals: NutritionTotals },
  Partial: { totals: NutritionTotals, missing: Schema.Array(Schema.String) }
})
export type MacroTotalView = typeof MacroTotalView.Type

export const WeekView = Schema.Struct({
  weekStart: MondayDate,
  planId: Schema.OptionFromNullOr(WeeklyPlanId),
  slots: Schema.Array(Schema.Struct({ slot: MealSlot, macros: Schema.OptionFromNullOr(MacroTotalView) })),
  days: Schema.Array(MacroTotalView),
  week: MacroTotalView,
  batches: Schema.Array(Schema.Struct({ recipeId: RecipeId, slotIds: Schema.Array(MealSlotId), servings: Schema.Int })),
  targets: Schema.Struct({
    household: Schema.Array(HouseholdTarget),
    members: Schema.Array(Schema.Struct({ memberId: MemberId, displayName: Schema.String, dailyKcal: Schema.Finite }))
  })
})
export type WeekView = typeof WeekView.Type

const slotFields = {
  day: MealSlot.fields.day,
  meal: Meal,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  servings: Servings
}

export const SlotWrite = Schema.TaggedUnion({
  Add: slotFields,
  Update: { slotId: MealSlotId, version: AggregateVersion, ...slotFields },
  Batch: {
    recipeId: RecipeId,
    portions: Schema.Array(Schema.Struct({ day: MealSlot.fields.day, meal: Meal, servings: Servings }))
  }
})
export type SlotWrite = typeof SlotWrite.Type

const undoable = { checkpointId: AgentCheckpointId }
const weekParams = { weekStart: MondayDate }
const versionQuery = { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) }

export class PlansGroup extends HttpApiGroup.make("plans")
  .add(
    HttpApiEndpoint.get("week", "/:weekStart", { params: weekParams, success: WeekView, error: HouseholdRequired }),
    HttpApiEndpoint.put("putSlots", "/:weekStart/slots", {
      params: weekParams,
      payload: SlotWrite,
      success: Schema.Struct({ ...undoable, slots: Schema.Array(MealSlot) }),
      error: [HouseholdRequired, SlotNotFound, RecipeNotFound, conflict]
    }),
    HttpApiEndpoint.delete("removeSlot", "/:weekStart/slots/:slotId", {
      params: { ...weekParams, slotId: MealSlotId },
      query: versionQuery,
      success: Schema.Struct(undoable),
      error: [HouseholdRequired, SlotNotFound, conflict]
    }),
    HttpApiEndpoint.post("copy", "/:weekStart/copy", {
      params: weekParams,
      payload: Schema.Struct({ targetWeekStart: MondayDate }),
      success: Schema.Struct({ ...undoable, slots: Schema.Array(MealSlot), skipped: Schema.Array(MealSlotId) }),
      error: [HouseholdRequired, PlanNotFound, WeekNotEmpty, RecipeNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/plans") {}

const listParams = { id: ShoppingListId }
const itemParams = { id: ShoppingListId, itemId: ShoppingListItemId }
const listResult = Schema.Struct({ ...undoable, list: ShoppingList })
const listErrors = [HouseholdRequired, ShoppingListNotFound, conflict] as const

export const ItemPatch = Schema.Struct({
  version: AggregateVersion,
  checked: Schema.optionalKey(Schema.Boolean),
  name: Schema.optionalKey(Schema.String),
  amount: Schema.optionalKey(Schema.NullOr(Amount))
})
export type ItemPatch = typeof ItemPatch.Type

export const NewItem = Schema.Struct({
  version: AggregateVersion,
  name: Schema.String,
  amount: Schema.NullOr(Amount)
})
export type NewItem = typeof NewItem.Type

export const ProductCandidate = Schema.Struct({
  productId: SilpoProductId,
  title: Schema.String,
  price: Schema.Finite,
  unit: Schema.String,
  inStock: Schema.Boolean
})
export type ProductCandidate = typeof ProductCandidate.Type

export const ItemMatch = Schema.Struct({
  itemId: ShoppingListItemId,
  candidates: Schema.Array(ProductCandidate),
  suggestion: Schema.OptionFromNullOr(
    Schema.Struct({ productId: SilpoProductId, quantity: Schema.Int, substituted: Schema.Boolean })
  )
})
export type ItemMatch = typeof ItemMatch.Type

export const CartLine = Schema.Struct({
  itemId: ShoppingListItemId,
  productId: SilpoProductId,
  quantity: Schema.Finite
})
export type CartLine = typeof CartLine.Type

export const CartSyncResult = Schema.Struct({
  checkpointId: Schema.OptionFromNullOr(AgentCheckpointId),
  changed: CartDiff,
  notApplied: Schema.Array(SilpoProductId),
  verified: Schema.Boolean
})
export type CartSyncResult = typeof CartSyncResult.Type

export class ShoppingListsGroup extends HttpApiGroup.make("shoppingLists")
  .add(
    HttpApiEndpoint.post("generate", "/generate", {
      payload: Schema.Struct({ weekStart: MondayDate }),
      success: Schema.Struct({ ...undoable, list: ShoppingList, missingRecipes: Schema.Array(MealSlotId) }),
      error: [HouseholdRequired, PlanNotFound, conflict]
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
      query: versionQuery,
      success: listResult,
      error: [...listErrors, ShoppingItemNotFound]
    }),
    HttpApiEndpoint.post("match", "/:id/silpo/match", {
      params: listParams,
      success: Schema.Array(ItemMatch),
      error: [HouseholdRequired, ShoppingListNotFound, SilpoCartRefused, SilpoCartDown]
    }),
    HttpApiEndpoint.post("sync", "/:id/silpo/sync", {
      params: listParams,
      payload: Schema.Struct({ version: AggregateVersion, lines: Schema.Array(CartLine) }),
      success: CartSyncResult,
      error: [...listErrors, ShoppingItemNotFound, SilpoCartRefused, SilpoCartDown]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/shopping-lists") {}

export const CartUndo = Schema.TaggedUnion({
  Reversed: { restored: CartDiff, notRestored: Schema.Array(SilpoProductId), verified: Schema.Boolean },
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
      error: [
        HouseholdRequired,
        CheckpointNotFound,
        CheckpointNotUndoable.pipe(HttpApiSchema.status(409)),
        UndoConflict.pipe(HttpApiSchema.status(409)),
        UndoExpired
      ]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/checkpoints") {}

/** What the planner needs of a Recipe: its name and usual servings. A subset of #43's `RecipeView`. */
export const RecipeSummary = Schema.Struct({ id: RecipeId, content: RecipeContent })
export type RecipeSummary = typeof RecipeSummary.Type

export class RecipesGroup extends HttpApiGroup.make("recipes")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: { limit: Schema.optional(Schema.NumberFromString) },
      success: Schema.Array(RecipeSummary),
      error: HouseholdRequired
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/recipes") {}
