import type {
  AgentCheckpointId,
  AggregateVersion,
  BoughtLines,
  CartLine,
  CartSyncResult,
  CheckpointNotFound,
  CheckpointNotUndoable,
  CheckpointsGroup,
  HouseholdRequired,
  ItemMatch,
  ItemPatch,
  MacroTotalView as MacroTotalViewSchema,
  MealSlot,
  MealSlotId,
  MondayDate,
  NewItem,
  PantryAmountTooLarge,
  PantryAmountNotFree,
  PantryFull,
  PantryItemNotFound,
  PantryUnitMismatch,
  PantryUnitNotConvertible,
  PlanNotFound,
  PlansGroup,
  ProductCandidate as ProductCandidateSchema,
  RecipeContent,
  RecipeId,
  RecipeNotFound,
  RevisionConflict,
  ShoppingItemNotFound,
  ShoppingList,
  ShoppingListFull,
  ShoppingListId,
  ShoppingListItemId,
  ShoppingListNotFound,
  ShoppingListsGroup,
  SignInRequired,
  SilpoCartDown,
  SilpoCartRefused,
  SlotNotFound,
  SlotProgressWrite,
  UnknownIngredient,
  EaterNotFound,
  SlotWrite,
  UndoConflict,
  UndoExpired,
  UndoView,
  WeekNotEmpty,
  WeekView
} from "@refood/domain"
import { Effect, Option } from "effect"
import type { HttpApiClient } from "effect/http-api"
import type { ApiUnavailable } from "./errors.ts"
import { callTimeout, silpoTimeout, transportFailures } from "./errors.ts"

/** A date that starts a week. */
export type Week = typeof MondayDate.Type
export type MacroTotalView = typeof MacroTotalViewSchema.Type
export type ProductCandidate = typeof ProductCandidateSchema.Type
/** What the planner needs of a Recipe: its id and content. Satisfied by `RecipeRecord`. */
export interface RecipeSummary {
  readonly id: RecipeId
  readonly content: RecipeContent
}

type Common = SignInRequired | HouseholdRequired | ApiUnavailable
interface Undoable {
  readonly checkpointId: AgentCheckpointId
}
interface ListWrite extends Undoable {
  readonly list: ShoppingList
}
type ListError = Common | ShoppingListNotFound | RevisionConflict

export type SlotError = Common | SlotNotFound | RecipeNotFound | EaterNotFound | RevisionConflict
export type MarkError =
  | Common
  | SlotNotFound
  | RecipeNotFound
  | RevisionConflict
  | UnknownIngredient
  | PantryItemNotFound
  | PantryUnitMismatch
  | PantryUnitNotConvertible
  | PantryAmountTooLarge
  | PantryAmountNotFree
export type CopyError = Common | PlanNotFound | WeekNotEmpty | RecipeNotFound
export type CartError = ListError | ShoppingItemNotFound | SilpoCartRefused | SilpoCartDown
export type UndoError = Common | CheckpointNotFound | CheckpointNotUndoable | UndoConflict | UndoExpired

/** The planning, shopping and undo calls. */
export interface PlanApiShape {
  readonly week: (weekStart: Week) => Effect.Effect<WeekView, Common>
  readonly putSlots: (weekStart: Week, write: SlotWrite) => Effect.Effect<Undoable, SlotError>
  readonly removeSlot: (
    weekStart: Week,
    slotId: MealSlotId,
    version: AggregateVersion
  ) => Effect.Effect<Undoable, SlotError>
  /** Records a meal's state, whether it was eaten, and the food set aside for it. */
  readonly markSlot: (
    weekStart: Week,
    slotId: MealSlotId,
    progress: SlotProgressWrite
  ) => Effect.Effect<Undoable & { readonly slot: MealSlot }, MarkError>
  readonly copyWeek: (
    from: Week,
    to: Week
  ) => Effect.Effect<Undoable & { readonly skipped: readonly MealSlotId[] }, CopyError>
  /** The newest ShoppingList, or none before the first one is made. */
  readonly currentList: Effect.Effect<Option.Option<ShoppingList>, Common>
  readonly generateList: (
    weekStart: Week
  ) => Effect.Effect<
    ListWrite & { readonly missingRecipes: readonly MealSlotId[] },
    Common | PlanNotFound | RevisionConflict
  >
  readonly addItem: (id: ShoppingListId, item: NewItem) => Effect.Effect<ListWrite, ListError | ShoppingListFull>
  readonly patchItem: (
    id: ShoppingListId,
    itemId: ShoppingListItemId,
    patch: ItemPatch
  ) => Effect.Effect<ListWrite, ListError | ShoppingItemNotFound>
  readonly removeItem: (
    id: ShoppingListId,
    itemId: ShoppingListItemId,
    version: AggregateVersion
  ) => Effect.Effect<ListWrite, ListError | ShoppingItemNotFound>
  /** Puts bought lines into the Pantry and marks them, as one checkpoint. */
  readonly addBought: (
    id: ShoppingListId,
    bought: BoughtLines
  ) => Effect.Effect<
    ListWrite,
    ListError | ShoppingItemNotFound | PantryUnitNotConvertible | PantryAmountTooLarge | PantryFull
  >
  readonly matchList: (id: ShoppingListId) => Effect.Effect<readonly ItemMatch[], CartError>
  readonly syncCart: (
    id: ShoppingListId,
    version: AggregateVersion,
    lines: readonly CartLine[]
  ) => Effect.Effect<CartSyncResult, CartError>
  readonly undo: (checkpointId: AgentCheckpointId) => Effect.Effect<UndoView, UndoError>
}

type Client = HttpApiClient.Client<typeof PlansGroup | typeof ShoppingListsGroup | typeof CheckpointsGroup>

/** `PlanApiShape` over the derived `RefoodApi` client. */
export const planApi = (client: Client): PlanApiShape => ({
  week: (weekStart) =>
    client.plans.week({ params: { weekStart } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  putSlots: (weekStart, payload) =>
    client.plans
      .putSlots({ params: { weekStart }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  removeSlot: (weekStart, slotId, version) =>
    client.plans
      .removeSlot({ params: { weekStart, slotId }, query: { version } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  markSlot: (weekStart, slotId, payload) =>
    client.plans
      .markSlot({ params: { weekStart, slotId }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  copyWeek: (from, targetWeekStart) =>
    client.plans
      .copy({ params: { weekStart: from }, payload: { targetWeekStart } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  currentList: client.shoppingLists.current().pipe(
    Effect.map(Option.some),
    Effect.timeout(callTimeout),
    Effect.catchTags({
      ...transportFailures,
      ShoppingListNotFound: () => Effect.succeed(Option.none<ShoppingList>())
    })
  ),
  generateList: (weekStart) =>
    client.shoppingLists
      .generate({ payload: { weekStart } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  addItem: (id, payload) =>
    client.shoppingLists
      .addItem({ params: { id }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  patchItem: (id, itemId, payload) =>
    client.shoppingLists
      .patchItem({ params: { id, itemId }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  removeItem: (id, itemId, version) =>
    client.shoppingLists
      .removeItem({ params: { id, itemId }, query: { version } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  addBought: (id, payload) =>
    client.shoppingLists
      .addBought({ params: { id }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  matchList: (id) =>
    client.shoppingLists
      .match({ params: { id } })
      .pipe(Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures)),
  syncCart: (id, version, lines) =>
    client.shoppingLists
      .sync({ params: { id }, payload: { version, lines } })
      .pipe(Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures)),
  undo: (id) =>
    client.checkpoints.undo({ params: { id } }).pipe(Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures))
})
