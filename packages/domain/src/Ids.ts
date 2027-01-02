import { Schema } from "effect"

/**
 * Ids are UUIDs chosen by the database, branded per aggregate so one kind of id can never be passed
 * where another is expected.
 */
const Uuid = Schema.String.check(Schema.isUUID())

export const HouseholdId = Uuid.pipe(Schema.brand("HouseholdId"))
export type HouseholdId = typeof HouseholdId.Type

export const MemberId = Uuid.pipe(Schema.brand("MemberId"))
export type MemberId = typeof MemberId.Type

export const KitchenNoteId = Uuid.pipe(Schema.brand("KitchenNoteId"))
export type KitchenNoteId = typeof KitchenNoteId.Type

export const RecipeId = Uuid.pipe(Schema.brand("RecipeId"))
export type RecipeId = typeof RecipeId.Type

export const RecipeRevisionId = Uuid.pipe(Schema.brand("RecipeRevisionId"))
export type RecipeRevisionId = typeof RecipeRevisionId.Type

export const PantryItemId = Uuid.pipe(Schema.brand("PantryItemId"))
export type PantryItemId = typeof PantryItemId.Type

export const MealPrepId = Uuid.pipe(Schema.brand("MealPrepId"))
export type MealPrepId = typeof MealPrepId.Type

export const MealPrepRevisionId = Uuid.pipe(Schema.brand("MealPrepRevisionId"))
export type MealPrepRevisionId = typeof MealPrepRevisionId.Type

export const AgentCheckpointId = Uuid.pipe(Schema.brand("AgentCheckpointId"))
export type AgentCheckpointId = typeof AgentCheckpointId.Type

export const ImportJobId = Uuid.pipe(Schema.brand("ImportJobId"))
export type ImportJobId = typeof ImportJobId.Type

export const WeeklyPlanId = Uuid.pipe(Schema.brand("WeeklyPlanId"))
export type WeeklyPlanId = typeof WeeklyPlanId.Type

export const MealSlotId = Uuid.pipe(Schema.brand("MealSlotId"))
export type MealSlotId = typeof MealSlotId.Type

export const ShoppingListId = Uuid.pipe(Schema.brand("ShoppingListId"))
export type ShoppingListId = typeof ShoppingListId.Type

export const SilpoConnectionId = Uuid.pipe(Schema.brand("SilpoConnectionId"))
export type SilpoConnectionId = typeof SilpoConnectionId.Type

export const ShoppingListItemId = Uuid.pipe(Schema.brand("ShoppingListItemId"))
export type ShoppingListItemId = typeof ShoppingListItemId.Type

/** A Member's message, named by the client that sends it, so that sending it again is the same message. */
export const ChatMessageId = Uuid.pipe(Schema.brand("ChatMessageId"))
export type ChatMessageId = typeof ChatMessageId.Type

/** One card in a ChatThread. A suggested Recipe is saved by its card's id. */
export const ChatCardId = Uuid.pipe(Schema.brand("ChatCardId"))
export type ChatCardId = typeof ChatCardId.Type

export const ChatThreadId = Uuid.pipe(Schema.brand("ChatThreadId"))
export type ChatThreadId = typeof ChatThreadId.Type

export const CookingSessionId = Uuid.pipe(Schema.brand("CookingSessionId"))
export type CookingSessionId = typeof CookingSessionId.Type
export const MediaId = Uuid.pipe(Schema.brand("MediaId"))
export type MediaId = typeof MediaId.Type

/** One stored profile picture. A new picture gets a new id, so its URL can be cached. */
export const AvatarId = Uuid.pipe(Schema.brand("AvatarId"))
export type AvatarId = typeof AvatarId.Type

export const InviteId = Uuid.pipe(Schema.brand("InviteId"))
export type InviteId = typeof InviteId.Type

export const McpGrantId = Uuid.pipe(Schema.brand("McpGrantId"))
export type McpGrantId = typeof McpGrantId.Type

export const PersonalTokenId = Uuid.pipe(Schema.brand("PersonalTokenId"))
export type PersonalTokenId = typeof PersonalTokenId.Type

/** One photo a Member put in a chat message. */
export const ChatPhotoId = Uuid.pipe(Schema.brand("ChatPhotoId"))
export type ChatPhotoId = typeof ChatPhotoId.Type
