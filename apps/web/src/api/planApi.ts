import type {
  AgentCheckpointId,
  CheckpointNotUndoable,
  HouseholdRequired,
  MealSlotId,
  RevisionConflict,
  ShoppingListId,
  SignInRequired,
  UndoConflict,
  AggregateVersion
} from "@refood/domain"
import { Effect, Option } from "effect"
import type { HttpApiClient } from "effect/http-api"
import type { ApiUnavailable } from "./errors.ts"
import { callTimeout, silpoTimeout, transportFailures } from "./errors.ts"
import type {
  CartLine,
  CartSyncResult,
  CheckpointNotFound,
  CheckpointsGroup,
  ItemMatch,
  ItemPatch,
  NewItem,
  PlanNotFound,
  PlansGroup,
  RecipeNotFound,
  RecipesGroup,
  RecipeSummary,
  ShoppingItemNotFound,
  ShoppingList,
  ShoppingListFull,
  ShoppingListItemId,
  ShoppingListNotFound,
  ShoppingListsGroup,
  SilpoCartDown,
  SilpoCartRefused,
  SlotNotFound,
  SlotWrite,
  UndoExpired,
  UndoView,
  Week,
  WeekNotEmpty,
  WeekView
} from "./planContract.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable
interface Undoable {
  readonly checkpointId: AgentCheckpointId
}
interface ListWrite extends Undoable {
  readonly list: ShoppingList
}
type ListError = Common | ShoppingListNotFound | RevisionConflict

export type SlotError = Common | SlotNotFound | RecipeNotFound | RevisionConflict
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
  readonly copyWeek: (
    from: Week,
    to: Week
  ) => Effect.Effect<Undoable & { readonly skipped: readonly MealSlotId[] }, CopyError>
  readonly recipes: Effect.Effect<readonly RecipeSummary[], Common>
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
  readonly matchList: (id: ShoppingListId) => Effect.Effect<readonly ItemMatch[], CartError>
  readonly syncCart: (
    id: ShoppingListId,
    version: AggregateVersion,
    lines: readonly CartLine[]
  ) => Effect.Effect<CartSyncResult, CartError>
  readonly undo: (checkpointId: AgentCheckpointId) => Effect.Effect<UndoView, UndoError>
}

type Client = HttpApiClient.Client<
  typeof PlansGroup | typeof ShoppingListsGroup | typeof CheckpointsGroup | typeof RecipesGroup
>

/** `PlanApiShape` over the derived client. */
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
  copyWeek: (from, targetWeekStart) =>
    client.plans
      .copy({ params: { weekStart: from }, payload: { targetWeekStart } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  recipes: client.recipes
    .list({ query: { limit: 100 } })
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
