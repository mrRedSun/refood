import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { RevisionConflict } from "./Errors.ts"
import { KitchenNote } from "./Household.ts"
import { AgentCheckpointId, KitchenNoteId } from "./Ids.ts"
import { AggregateVersion } from "./Version.ts"

/** No live note of the caller's Household has this id. */
export class KitchenNoteNotFound extends Schema.TaggedError<KitchenNoteNotFound>()(
  "KitchenNoteNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The Household's KitchenNotes, newest first. Undo of a delete is `/api/checkpoints/:id/undo`. */
export class KitchenNotesGroup extends HttpApiGroup.make("kitchenNotes")
  .add(
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(KitchenNote), error: HouseholdRequired }),
    HttpApiEndpoint.delete("remove", "/:id", {
      params: { id: KitchenNoteId },
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: Schema.Struct({ checkpointId: AgentCheckpointId }),
      error: [HouseholdRequired, KitchenNoteNotFound, RevisionConflict]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/kitchen-notes") {}
