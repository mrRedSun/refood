import { Effect, Schema } from "effect"
import { CartDiff } from "./Cart.ts"
import { CheckpointEntry, CheckpointState } from "./Checkpoint.ts"
import { MondayDate } from "./Dates.ts"
import {
  AgentCheckpointId,
  ChatThreadId,
  CookingSessionId,
  HouseholdId,
  ImportJobId,
  MealSlotId,
  MemberId,
  RecipeId,
  RecipeRevisionId,
  ShoppingListId,
  SilpoConnectionId,
  WeeklyPlanId
} from "./Ids.ts"
import { NutritionTotals } from "./Macros.ts"
import { MealState, Reservations, uncooked } from "./Meals.ts"
import { RecipeImage } from "./Photo.ts"
import { RecipeContent, Servings } from "./Recipe.ts"
import { ShoppingListItem } from "./Shopping.ts"
import { AggregateVersion } from "./Version.ts"

const Timestamp = Schema.DateTimeUtcFromString

/** A dish the Household can cook, identified across all of its changes. */
export const Recipe = Schema.Struct({
  id: RecipeId,
  householdId: HouseholdId,
  currentRevisionId: RecipeRevisionId,
  version: AggregateVersion,
  deletedAt: Schema.OptionFromNullOr(Timestamp)
})
export type Recipe = typeof Recipe.Type

/**
 * The unchangeable content of a Recipe as it stood after one change. `macroOverride` replaces the
 * total computed from ingredients when a Member has entered one.
 */
export const RecipeRevision = Schema.Struct({
  id: RecipeRevisionId,
  recipeId: RecipeId,
  number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  content: RecipeContent,
  macroOverride: Schema.OptionFromNullOr(NutritionTotals),
  image: Schema.OptionFromNullOr(RecipeImage),
  authorId: MemberId,
  createdAt: Timestamp
})
export type RecipeRevision = typeof RecipeRevision.Type

/**
 * The Silpo cart change one turn made, with the SilpoConnection whose cart it changed, so undo
 * goes to the same cart.
 */
export const CheckpointCart = Schema.Struct({
  connectionId: SilpoConnectionId,
  diff: CartDiff
})
export type CheckpointCart = typeof CheckpointCart.Type

/** All the changes the agent made in one turn of conversation, undoable as a whole. */
export const AgentCheckpoint = Schema.Struct({
  id: AgentCheckpointId,
  householdId: HouseholdId,
  authorId: MemberId,
  state: CheckpointState,
  entries: Schema.Array(CheckpointEntry),
  cart: Schema.OptionFromNullOr(CheckpointCart),
  createdAt: Timestamp
})
export type AgentCheckpoint = typeof AgentCheckpoint.Type

/** What an ImportJob reads from. */
export const ImportSource = Schema.TaggedUnion({
  Page: { url: Schema.NonEmptyString },
  Video: { url: Schema.NonEmptyString },
  Text: { text: Schema.NonEmptyString.check(Schema.isMaxLength(50_000)) },
  Photo: { path: Schema.NonEmptyString }
})
export type ImportSource = typeof ImportSource.Type

/** Why an ImportJob stopped without a Recipe. The client shows each one as a fixed message. */
export const ImportFailure = Schema.Literals([
  "unsupportedSource",
  "sourceUnavailable",
  "tooLarge",
  "tooLong",
  "noRecipeFound",
  "modelUnavailable",
  "timedOut",
  "cancelled",
  // Saved with ImportJobs: values are only ever added.
  "siteSilent",
  "siteBroken",
  "siteBusy",
  "siteBlocked",
  "videoSiteSilent",
  "videoSiteBroken",
  "videoSiteBusy",
  "videoSiteBlocked",
  "videoSiteUnclear",
  "modelSilent",
  "modelBroken",
  "modelBusy",
  "modelRefused",
  "quotaExhausted",
  "internal"
])
export type ImportFailure = typeof ImportFailure.Type

/** What an ImportJob needs from the Member before it can finish. */
export const ImportAsk = Schema.Literals(["pickRecipe", "confirmEstimates", "enterServings"])
export type ImportAsk = typeof ImportAsk.Type

/**
 * The stages an ImportJob moves through (docs/ARCHITECTURE.md, "Import progress"). `Failed` names
 * its reason and `NeedsInput` what it asks, so a client that reconnects can show either.
 */
export const ImportStage = Schema.TaggedUnion({
  Validating: {},
  ReadingSource: {},
  Downloading: {},
  SamplingFrames: {},
  Extracting: {},
  Grounding: {},
  Completed: {},
  NeedsInput: { ask: ImportAsk },
  Failed: {
    reason: ImportFailure,
    /** How long a video may be, on a `tooLong` failure: the server's setting when it refused. */
    maxVideoSeconds: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0)))
  }
})
export type ImportStage = typeof ImportStage.Type

/** One request to turn outside material into a Recipe. */
export const ImportJob = Schema.Struct({
  id: ImportJobId,
  householdId: HouseholdId,
  requestedBy: MemberId,
  source: ImportSource,
  stage: ImportStage,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  createdAt: Timestamp
})
export type ImportJob = typeof ImportJob.Type

/** The meals a Household intends to eat in one week, starting on Monday. */
export const WeeklyPlan = Schema.Struct({
  id: WeeklyPlanId,
  householdId: HouseholdId,
  weekStart: MondayDate,
  version: AggregateVersion
})
export type WeeklyPlan = typeof WeeklyPlan.Type

export const Meal = Schema.Literals(["breakfast", "lunch", "dinner", "snack"])
export type Meal = typeof Meal.Type

/**
 * Who a MealSlot is for: everyone in the Household, whoever joins later included, or some of its
 * Members, at least one and each once.
 */
export const Eaters = Schema.TaggedUnion({
  Everyone: {},
  Members: { memberIds: Schema.Array(MemberId).check(Schema.isMinLength(1), Schema.isUnique()) }
})
export type Eaters = typeof Eaters.Type

export const everyone: Eaters = Eaters.cases.Everyone.make({})

/** Whether two Eaters are the same people, in whatever order. */
export const sameEaters = (left: Eaters, right: Eaters): boolean =>
  left._tag === "Everyone" || right._tag === "Everyone"
    ? left._tag === right._tag
    : left.memberIds.length === right.memberIds.length && left.memberIds.every((id) => right.memberIds.includes(id))

/** Whether a Member eats a MealSlot's dish. */
export const eats = (eaters: Eaters, memberId: MemberId): boolean =>
  eaters._tag === "Everyone" || eaters.memberIds.includes(memberId)

/**
 * One place in a WeeklyPlan, a given meal on a given day. A meal may hold several, each for
 * everyone or for some Members only.
 */
export const MealSlot = Schema.Struct({
  id: MealSlotId,
  weeklyPlanId: WeeklyPlanId,
  day: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
  meal: Meal,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  servings: Servings,
  eatenBy: Eaters.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(everyone)),
    Schema.withConstructorDefault(Effect.succeed(everyone))
  ),
  state: MealState.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({ _tag: "Uncooked" as const })),
    Schema.withConstructorDefault(Effect.succeed(uncooked))
  ),
  /** Whether the meal has been eaten, which says nothing of how far its food had come. */
  eaten: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  /** The Pantry food set aside for this meal; once it is eaten, what the meal took. */
  reserved: Reservations.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([]))
  ),
  version: AggregateVersion
})
export type MealSlot = typeof MealSlot.Type

/** The ingredients a Household needs to buy. */
export const ShoppingList = Schema.Struct({
  id: ShoppingListId,
  householdId: HouseholdId,
  weeklyPlanId: Schema.OptionFromNullOr(WeeklyPlanId),
  items: Schema.Array(ShoppingListItem),
  version: AggregateVersion
})
export type ShoppingList = typeof ShoppingList.Type

/**
 * A Member's authorization for refood to act on their own Silpo account. Tokens are not part of
 * it: only `packages/silpo` decrypts them. `sharedWithHousehold` is the Member's explicit grant of
 * cart access to the Household.
 */
export const SilpoConnection = Schema.Struct({
  id: SilpoConnectionId,
  memberId: MemberId,
  householdId: HouseholdId,
  sharedWithHousehold: Schema.Boolean,
  status: Schema.Literals(["Connected", "ReauthorizationRequired"])
})
export type SilpoConnection = typeof SilpoConnection.Type

/** One occasion of cooking a Recipe step by step. */
export const CookingSession = Schema.Struct({
  id: CookingSessionId,
  memberId: MemberId,
  recipeRevisionId: RecipeRevisionId,
  servings: Servings,
  step: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  startedAt: Timestamp
})
export type CookingSession = typeof CookingSession.Type

/** A conversation with the agent, owned by one Member, who can share it with the Household. */
export const ChatThread = Schema.Struct({
  id: ChatThreadId,
  memberId: MemberId,
  householdId: HouseholdId,
  title: Schema.OptionFromNullOr(Schema.NonEmptyString.check(Schema.isMaxLength(120))),
  sharedWithHousehold: Schema.Boolean,
  createdAt: Timestamp
})
export type ChatThread = typeof ChatThread.Type
