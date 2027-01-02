import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { IsoDate } from "./Dates.ts"
import { RevisionConflict } from "./Errors.ts"
import { AgentCheckpointId, MealPrepId, MealPrepRevisionId } from "./Ids.ts"
import { CookedInFuture, MealPrepArchived, MealPrepInvalid, MealPrepPartNotFound, PrepProgress } from "./MealPrep.ts"
import { PrepEvent } from "./MealPrepCooking.ts"
import { FinishDishes, LeftOutMeal, MealPrepSummary, MealPrepView } from "./MealPrepView.ts"
import { PantryFull } from "./Pantry.ts"
import { AggregateVersion } from "./Version.ts"

/** No live MealPrep of the caller's Household has this id. */
export class MealPrepNotFound extends Schema.TaggedError<MealPrepNotFound>()(
  "MealPrepNotFound",
  {},
  { httpApiStatus: 404 }
) {}

const params = { id: MealPrepId }
const written = { checkpointId: AgentCheckpointId, view: MealPrepView }

/** Which MealPreps to list: those still to cook, or the archived ones, newest first. */
export const MealPrepStatus = Schema.Literals(["active", "archived"])
export type MealPrepStatus = typeof MealPrepStatus.Type

/**
 * Cooking a MealPrep. Only the chef writes one. Every call but `progress` is an AgentCheckpoint of
 * its own, and Undo is `/api/checkpoints/:id/undo`.
 */
export class MealPrepsGroup extends HttpApiGroup.make("mealPreps")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: { status: MealPrepStatus },
      success: Schema.Array(MealPrepSummary),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("get", "/:id", {
      params,
      success: MealPrepView,
      error: [HouseholdRequired, MealPrepNotFound]
    }),
    // Sent for every tap at the stove, from any device. It answers what all of them did so far.
    HttpApiEndpoint.post("progress", "/:id/progress", {
      params,
      payload: Schema.Struct({ revisionId: MealPrepRevisionId, event: PrepEvent }),
      success: PrepProgress,
      error: [HouseholdRequired, MealPrepNotFound, RevisionConflict, MealPrepArchived, MealPrepPartNotFound]
    }),
    HttpApiEndpoint.post("finish", "/:id/finish", {
      params,
      payload: FinishDishes,
      success: Schema.Struct({ ...written, leftOut: Schema.Array(LeftOutMeal) }),
      error: [
        HouseholdRequired,
        MealPrepNotFound,
        RevisionConflict,
        MealPrepArchived,
        MealPrepPartNotFound,
        CookedInFuture,
        PantryFull
      ]
    }),
    HttpApiEndpoint.post("move", "/:id/day", {
      params,
      payload: Schema.Struct({ version: AggregateVersion, cookOn: IsoDate }),
      success: Schema.Struct(written),
      error: [HouseholdRequired, MealPrepNotFound, RevisionConflict, MealPrepArchived]
    }),
    HttpApiEndpoint.post("end", "/:id/end", {
      params,
      success: Schema.Struct(written),
      error: [HouseholdRequired, MealPrepNotFound]
    }),
    // Both refuse when another MealPrep cooks one of its meals by now.
    HttpApiEndpoint.post("resume", "/:id/continue", {
      params,
      success: Schema.Struct(written),
      error: [HouseholdRequired, MealPrepNotFound, MealPrepInvalid]
    }),
    HttpApiEndpoint.post("startOver", "/:id/start-over", {
      params,
      success: Schema.Struct(written),
      error: [HouseholdRequired, MealPrepNotFound, MealPrepInvalid]
    }),
    // At the version the Member saw, so a change made meanwhile on another device asks again. One
    // that is gone already answers MealPrepNotFound and changes nothing.
    HttpApiEndpoint.delete("remove", "/:id", {
      params,
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: Schema.Struct({ checkpointId: AgentCheckpointId }),
      error: [HouseholdRequired, MealPrepNotFound, RevisionConflict]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/meal-preps") {}
