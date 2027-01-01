import type {
  HouseholdRequired,
  PantryAmountTooLarge,
  PantryChange,
  PantryFull,
  PantryGroup,
  PantryItem,
  PantryItemNotFound,
  PantryResult,
  PantryUnitMismatch,
  PantryUnitNotConvertible,
  RevisionConflict,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { type ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable

export type PantryWriteError =
  | Common
  | PantryItemNotFound
  | RevisionConflict
  | PantryUnitNotConvertible
  | PantryUnitMismatch
  | PantryAmountTooLarge
  | PantryFull

/** The Household's Pantry. */
export interface PantryApiShape {
  readonly pantry: Effect.Effect<readonly PantryItem[], Common>
  /** 1 to 100 changes, applied all or nothing. */
  readonly changePantry: (changes: readonly PantryChange[]) => Effect.Effect<PantryResult, PantryWriteError>
}

/** `PantryApiShape` over the derived `RefoodApi` client. */
export const pantryApi = (client: HttpApiClient.Client<typeof PantryGroup>): PantryApiShape => ({
  pantry: client.pantry.items().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  changePantry: (changes) =>
    client.pantry
      .change({ payload: { changes } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
