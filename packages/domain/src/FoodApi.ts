import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { CorrectedFood, EstimatedFood, FoodKey } from "./FoodEstimates.ts"

/** A Member's figures that 100 g cannot hold, or whose energy does not add up, are not kept. */
export class FoodFiguresRefused extends Schema.TaggedError<FoodFiguresRefused>()(
  "FoodFiguresRefused",
  { reason: Schema.Literals(["impossible", "energyMismatch"]) },
  { httpApiStatus: 400 }
) {}

/**
 * The estimated figures of the foods in the Recipes a Member can see, which the web app counts with
 * beside the reference list it ships, and the Household's own corrections, which come first.
 */
export class FoodsGroup extends HttpApiGroup.make("foods")
  .add(
    HttpApiEndpoint.get("estimates", "/estimates", {
      success: Schema.Array(EstimatedFood),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("corrections", "/corrections", {
      success: Schema.Array(CorrectedFood),
      error: HouseholdRequired
    }),
    // One food's figures for the whole Household, in place of any it gave before.
    HttpApiEndpoint.put("correct", "/corrections", {
      payload: CorrectedFood,
      success: Schema.Void,
      error: [HouseholdRequired, FoodFiguresRefused]
    }),
    // Back to the reference list or the estimate. A food with no correction is left as it is.
    HttpApiEndpoint.post("reset", "/corrections/reset", {
      payload: Schema.Struct({ key: FoodKey }),
      success: Schema.Void,
      error: HouseholdRequired
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/foods") {}
