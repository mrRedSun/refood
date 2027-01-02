import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { ChefModelChoice, ClaudeEffort } from "./ChefModel.ts"

/** The setting belongs to the people who run the server: the Members of its first Household. */
export class ChefModelForbidden extends Schema.TaggedError<ChefModelForbidden>()(
  "ChefModelForbidden",
  {},
  { httpApiStatus: 403 }
) {}

/** This server's chef does not run on Claude, so there is no model to choose. */
export class ChefNotOnClaude extends Schema.TaggedError<ChefNotOnClaude>()(
  "ChefNotOnClaude",
  {},
  { httpApiStatus: 404 }
) {}

export const ChefModelSettings = Schema.Struct({
  /** What the server's environment says, which holds while nothing is chosen. */
  server: Schema.Struct({ model: Schema.NonEmptyString, effort: ClaudeEffort }),
  chosen: Schema.NullOr(ChefModelChoice)
})
export type ChefModelSettings = typeof ChefModelSettings.Type

const answer = {
  success: ChefModelSettings,
  error: [HouseholdRequired, ChefModelForbidden, ChefNotOnClaude]
}

/** One setting for the whole instance, so no request names anything. `delete` returns to the server's. */
export class ChefModelGroup extends HttpApiGroup.make("chefModel")
  .add(
    HttpApiEndpoint.get("get", "/chef-model", answer),
    HttpApiEndpoint.put("choose", "/chef-model", { payload: ChefModelChoice, ...answer }),
    HttpApiEndpoint.delete("reset", "/chef-model", answer)
  )
  .middleware(SessionAuth)
  .prefix("/api") {}
