import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { SessionAuth } from "./Api.ts"
import { ReleaseNoteId, Since } from "./WhatsNew.ts"

/** A Member's own mark in the list of what changed, and whether they want to be told. */
export const WhatsNewSettings = Schema.Struct({ since: Since, tell: Schema.Boolean })
export type WhatsNewSettings = typeof WhatsNewSettings.Type

/** What to change of them. A key left out stays as it is. */
export const WhatsNewChange = Schema.Struct({
  seen: Schema.optionalKey(ReleaseNoteId),
  tell: Schema.optionalKey(Schema.Boolean)
})
export type WhatsNewChange = typeof WhatsNewChange.Type

/** Both endpoints act on the signed-in Member alone, so no request can name another's. */
export class WhatsNewGroup extends HttpApiGroup.make("whatsNew")
  .add(
    HttpApiEndpoint.get("get", "/whats-new", { success: WhatsNewSettings }),
    HttpApiEndpoint.patch("change", "/whats-new", { payload: WhatsNewChange, success: HttpApiSchema.NoContent })
  )
  .middleware(SessionAuth)
  .prefix("/api") {}
