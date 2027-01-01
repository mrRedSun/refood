import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { EstimatedFood } from "./FoodEstimates.ts"

/**
 * The estimated figures of the foods in the Recipes a Member can see, which the web app counts with
 * beside the reference list it ships.
 */
export class FoodsGroup extends HttpApiGroup.make("foods")
  .add(
    HttpApiEndpoint.get("estimates", "/estimates", {
      success: Schema.Array(EstimatedFood),
      error: HouseholdRequired
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/foods") {}
