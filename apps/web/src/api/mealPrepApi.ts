import type {
  AgentCheckpointId,
  AggregateVersion,
  CookedInFuture,
  FinishDishes,
  HouseholdRequired,
  IsoDate,
  LeftOutMeal,
  MealPrepArchived,
  MealPrepId,
  MealPrepInvalid,
  MealPrepNotFound,
  MealPrepPartNotFound,
  MealPrepRevisionId,
  MealPrepsGroup,
  MealPrepStatus,
  MealPrepSummary,
  MealPrepView,
  PantryFull,
  PrepEvent,
  PrepProgress,
  RevisionConflict,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { type ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable

/** A write to a MealPrep: what it is now, and the checkpoint that undoes the write. */
export interface MealPrepWritten {
  readonly checkpointId: AgentCheckpointId
  readonly view: MealPrepView
}

export type PrepProgressError = Common | MealPrepNotFound | RevisionConflict | MealPrepArchived | MealPrepPartNotFound

export type FinishError = PrepProgressError | CookedInFuture | PantryFull

/** The Household's MealPreps. Only the chef writes what is in them. */
export interface MealPrepApiShape {
  readonly mealPreps: (status: MealPrepStatus) => Effect.Effect<readonly MealPrepSummary[], Common>
  readonly mealPrep: (id: MealPrepId) => Effect.Effect<MealPrepView, Common | MealPrepNotFound>
  /** Adds one thing that happened at the stove, and answers what every device did so far. */
  readonly addPrepEvent: (
    id: MealPrepId,
    revisionId: MealPrepRevisionId,
    event: PrepEvent
  ) => Effect.Effect<PrepProgress, PrepProgressError>
  readonly finishDishes: (
    id: MealPrepId,
    dishes: FinishDishes
  ) => Effect.Effect<MealPrepWritten & { readonly leftOut: readonly LeftOutMeal[] }, FinishError>
  readonly moveMealPrep: (
    id: MealPrepId,
    version: AggregateVersion,
    cookOn: IsoDate
  ) => Effect.Effect<MealPrepWritten, Common | MealPrepNotFound | RevisionConflict | MealPrepArchived>
  readonly resumeMealPrep: (
    id: MealPrepId
  ) => Effect.Effect<MealPrepWritten, Common | MealPrepNotFound | MealPrepInvalid>
  readonly startMealPrepOver: (
    id: MealPrepId
  ) => Effect.Effect<MealPrepWritten, Common | MealPrepNotFound | MealPrepInvalid>
}

/** `MealPrepApiShape` over the derived `RefoodApi` client. */
export const mealPrepApi = (client: HttpApiClient.Client<typeof MealPrepsGroup>): MealPrepApiShape => ({
  mealPreps: (status) =>
    client.mealPreps.list({ query: { status } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  mealPrep: (id) =>
    client.mealPreps.get({ params: { id } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  addPrepEvent: (id, revisionId, event) =>
    client.mealPreps
      .progress({ params: { id }, payload: { revisionId, event } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  finishDishes: (id, payload) =>
    client.mealPreps
      .finish({ params: { id }, payload })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  moveMealPrep: (id, version, cookOn) =>
    client.mealPreps
      .move({ params: { id }, payload: { version, cookOn } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  resumeMealPrep: (id) =>
    client.mealPreps.resume({ params: { id } }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  startMealPrepOver: (id) =>
    client.mealPreps
      .startOver({ params: { id } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
