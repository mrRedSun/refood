import type {
  ChefModelChoice,
  ChefModelForbidden,
  ChefModelGroup,
  ChefModelSettings,
  ChefNotOnClaude,
  HouseholdRequired,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, transportFailures, type ApiUnavailable } from "./errors.ts"

type ChefModelCall = Effect.Effect<
  ChefModelSettings,
  SignInRequired | HouseholdRequired | ChefModelForbidden | ChefNotOnClaude | ApiUnavailable
>

/** The chef's Claude model, which only the Members who run the server may see and change. */
export interface ChefModelApiShape {
  readonly chefModel: ChefModelCall
  readonly chooseChefModel: (choice: ChefModelChoice) => ChefModelCall
  /** Returns to what the server's environment says. */
  readonly resetChefModel: ChefModelCall
}

/** `ChefModelApiShape` over the derived `RefoodApi` client. */
export const chefModelApi = (client: HttpApiClient.Client<typeof ChefModelGroup>): ChefModelApiShape => ({
  chefModel: client.chefModel.get().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  chooseChefModel: (choice) =>
    client.chefModel.choose({ payload: choice }).pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  resetChefModel: client.chefModel.reset().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
