import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { RevisionConflict } from "./Errors.ts"
import { AgentCheckpointId } from "./Ids.ts"
import {
  PantryAmountTooLarge,
  PantryChange,
  PantryFull,
  PantryItem,
  PantryItemChange,
  PantryItemNotFound,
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
        PantryFull
      ]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/pantry") {}
