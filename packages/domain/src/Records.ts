import { Schema } from "effect"
import { CartDiff } from "./Cart.ts"
import { CheckpointEntry, CheckpointState } from "./Checkpoint.ts"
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

/** Licenses that need no attribution. */
const UnattributedLicense = Schema.Literals(["CC0", "PD", "uploaded"])
/** Licenses that require the author and the source to be named. */
const AttributedLicense = Schema.Literals(["CC-BY", "CC-BY-SA"])

/**
 * Licenses a found dish photo may have, made from the two that `RecipeImage` uses so they can't
 * drift apart. Non-commercial and no-derivatives licenses are refused.
 */
export const ImageLicense = Schema.Literals([...UnattributedLicense.literals, ...AttributedLicense.literals])
export type ImageLicense = typeof ImageLicense.Type

/**
 * A dish photo, with the attribution shown beside it. CC-BY and CC-BY-SA require the author and
 * the source to be named, so a photo under those licenses cannot be stored without them; an
 * uploaded, CC0 or public-domain photo may leave them out.
 */
export const RecipeImage = Schema.Union([
  Schema.Struct({
    path: Schema.NonEmptyString,
    license: UnattributedLicense,
    sourceUrl: Schema.OptionFromNullOr(Schema.NonEmptyString),
    author: Schema.OptionFromNullOr(Schema.NonEmptyString)
  }),
  Schema.Struct({
    path: Schema.NonEmptyString,
    license: AttributedLicense,
    sourceUrl: Schema.NonEmptyString,
    author: Schema.NonEmptyString
  })
])
export type RecipeImage = typeof RecipeImage.Type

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
  "cancelled"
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
  Failed: { reason: ImportFailure }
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

const dateOf = (text: string): Date => new Date(`${text}T00:00:00Z`)

/** A calendar date with no time, such as 2026-12-28. It must be a real date: 2026-13-45 is refused. */
export const IsoDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter((text: string) => {
    const date = dateOf(text)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
  })
).pipe(Schema.brand("IsoDate"))
export type IsoDate = typeof IsoDate.Type

/** A calendar date that falls on a Monday, the day a WeeklyPlan starts. */
export const MondayDate = IsoDate.check(Schema.makeFilter((date: string) => dateOf(date).getUTCDay() === 1))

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

/** One place in a WeeklyPlan, a given meal on a given day. */
export const MealSlot = Schema.Struct({
  id: MealSlotId,
  weeklyPlanId: WeeklyPlanId,
  day: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
  meal: Meal,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  servings: Servings,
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
