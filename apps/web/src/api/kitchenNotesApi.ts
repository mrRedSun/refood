import type {
  AgentCheckpointId,
  AggregateVersion,
  HouseholdRequired,
  KitchenNote,
  KitchenNoteId,
  KitchenNoteNotFound,
  KitchenNotesGroup,
  RevisionConflict,
  SignInRequired
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { type ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable

/** The Household's KitchenNotes, as Profile shows them. */
export interface KitchenNotesApiShape {
  /** Newest first. */
  readonly kitchenNotes: Effect.Effect<readonly KitchenNote[], Common>
  readonly removeKitchenNote: (
    id: KitchenNoteId,
    version: AggregateVersion
  ) => Effect.Effect<{ readonly checkpointId: AgentCheckpointId }, Common | KitchenNoteNotFound | RevisionConflict>
}

/** `KitchenNotesApiShape` over the derived `RefoodApi` client. */
export const kitchenNotesApi = (client: HttpApiClient.Client<typeof KitchenNotesGroup>): KitchenNotesApiShape => ({
  kitchenNotes: client.kitchenNotes.list().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  removeKitchenNote: (id, version) =>
    client.kitchenNotes
      .remove({ params: { id }, query: { version } })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
