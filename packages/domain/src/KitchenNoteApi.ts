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

/** A note as the Members' list shows it: who added it, and when it was first written. */
export const KitchenNoteView = Schema.Struct({ ...KitchenNote.fields, addedAt: Schema.DateTimeUtcFromString })
export type KitchenNoteView = typeof KitchenNoteView.Type

/** A note's text as a Member writes it: trimmed, and as long as a note may be. */
export const KitchenNoteText = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(500))

/** What a write answers: the note, and the checkpoint whose Undo takes it back. */
export const KitchenNoteWritten = Schema.Struct({ note: KitchenNote, checkpointId: AgentCheckpointId })

/**
 * The Household's KitchenNotes, newest first. A Member adds, edits and deletes them here, each as
 * an AgentCheckpoint of its own; Undo is `/api/checkpoints/:id/undo`.
 */
export class KitchenNotesGroup extends HttpApiGroup.make("kitchenNotes")
  .add(
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(KitchenNoteView), error: HouseholdRequired }),
    HttpApiEndpoint.post("add", "/", {
      payload: Schema.Struct({ text: KitchenNoteText }),
      success: KitchenNoteWritten,
      error: HouseholdRequired
    }),
    // A note someone else changed meanwhile is a conflict, and is not overwritten.
    HttpApiEndpoint.patch("edit", "/:id", {
      params: { id: KitchenNoteId },
      payload: Schema.Struct({ version: AggregateVersion, text: KitchenNoteText }),
      success: KitchenNoteWritten,
      error: [HouseholdRequired, KitchenNoteNotFound, RevisionConflict]
    }),
    HttpApiEndpoint.delete("remove", "/:id", {
      params: { id: KitchenNoteId },
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: Schema.Struct({ checkpointId: AgentCheckpointId }),
      error: [HouseholdRequired, KitchenNoteNotFound, RevisionConflict]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/kitchen-notes") {}
