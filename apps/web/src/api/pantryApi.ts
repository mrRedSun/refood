import type {
  HouseholdRequired,
  Locale,
  PantryAmountTooLarge,
  PantryChange,
  PantryChefUnavailable,
  PantryFull,
  PantryGroup,
  PantryItem,
  PantryItemNotFound,
  PantryRecipeNotFound,
  PantryResult,
  PantryTold,
  PantryUnitMismatch,
  PantryUnitNotConvertible,
  RevisionConflict,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { type ApiUnavailable, callTimeout, chefTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable

export type PantryWriteError =
  | Common
  | PantryItemNotFound
  | RevisionConflict
  | PantryUnitNotConvertible
  | PantryUnitMismatch
  | PantryAmountTooLarge
  | PantryRecipeNotFound
  | PantryFull

/** The Household's Pantry. */
export interface PantryApiShape {
  readonly pantry: Effect.Effect<readonly PantryItem[], Common>
  /** 1 to 100 changes, applied all or nothing. */
  readonly changePantry: (changes: readonly PantryChange[]) => Effect.Effect<PantryResult, PantryWriteError>
  /** What a Member says in plain words, which the chef turns into changes or a question. */
  readonly tellPantry: (text: string, locale: Locale) => Effect.Effect<PantryTold, Common | PantryChefUnavailable>
}

/** `PantryApiShape` over the derived `RefoodApi` client. */
export const pantryApi = (client: HttpApiClient.Client<typeof PantryGroup>): PantryApiShape => ({
  pantry: client.pantry.items().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  changePantry: (changes) =>
    client.pantry
      .change({ payload: { changes } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  tellPantry: (text, locale) =>
    client.pantry
      .tell({ payload: { text, locale } })
      .pipe(Effect.timeout(chefTimeout), Effect.catchTags(transportFailures))
})
