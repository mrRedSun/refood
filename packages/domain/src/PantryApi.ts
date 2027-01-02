import { Schema } from "effect"
import { ServiceCause } from "./Outage.ts"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { RevisionConflict } from "./Errors.ts"
import { AgentCheckpointId } from "./Ids.ts"
import { Locale } from "./Locale.ts"
import {
  PantryAmountTooLarge,
  PantryChange,
  PantryFull,
  PantryItem,
  PantryItemChange,
  PantryItemNotFound,
  PantryRecipeNotFound,
  PantryUnitMismatch,
  PantryUnitNotConvertible
} from "./Pantry.ts"

/** Changes applied all or nothing, as one AgentCheckpoint. */
export const PantryChanges = Schema.Struct({
  changes: Schema.Array(PantryChange).check(Schema.isMinLength(1), Schema.isMaxLength(100))
})
export type PantryChanges = typeof PantryChanges.Type

/** The Pantry after the changes, what they did, and the checkpoint that undoes them. */
export const PantryResult = Schema.Struct({
  checkpointId: AgentCheckpointId,
  items: Schema.Array(PantryItem),
  changed: Schema.Array(PantryItemChange)
})
export type PantryResult = typeof PantryResult.Type

/** What a Member says they bought, used or ran out of, and the language they are using. */
export const PantryTell = Schema.Struct({
  text: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  locale: Locale
})
export type PantryTell = typeof PantryTell.Type

/**
 * What came of it. `Changed` is the result of `/changes`, with the chef's words when there is
 * something to say, such as a question about a part that was left out. `Unchanged` is the chef's
 * short question or remark when nothing was changed.
 */
export const PantryTold = Schema.TaggedUnion({
  Changed: { ...PantryResult.fields, words: Schema.OptionFromNullOr(Schema.NonEmptyString) },
  Unchanged: { words: Schema.NonEmptyString }
})
export type PantryTold = typeof PantryTold.Type

/** The chef could not be asked, and nothing was changed. */
export class PantryChefUnavailable extends Schema.TaggedError<PantryChefUnavailable>()(
  "PantryChefUnavailable",
  { failure: Schema.optionalKey(ServiceCause) },
  { httpApiStatus: 503 }
) {}

/** The Household's Pantry. Undo is `/api/checkpoints/:id/undo`. */
export class PantryGroup extends HttpApiGroup.make("pantry")
  .add(
    HttpApiEndpoint.get("items", "/", { success: Schema.Array(PantryItem), error: HouseholdRequired }),
    HttpApiEndpoint.post("change", "/changes", {
      payload: PantryChanges,
      success: PantryResult,
      error: [
        HouseholdRequired,
        PantryItemNotFound,
        RevisionConflict,
        PantryUnitNotConvertible,
        PantryUnitMismatch,
        PantryAmountTooLarge,
        PantryRecipeNotFound,
        PantryFull
      ]
    }),
    HttpApiEndpoint.post("tell", "/tell", {
      payload: PantryTell,
      success: PantryTold,
      error: [HouseholdRequired, PantryChefUnavailable]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/pantry") {}
