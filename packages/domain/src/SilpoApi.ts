import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { HouseholdRequired, SessionAuth } from "./Api.ts"
import { ServiceCause } from "./Outage.ts"
import { SilpoConnection } from "./Records.ts"

/** Silpo OAuth is not configured on this deployment (`SILPO_TOKEN_KEYS` unset). */
export class SilpoNotConfigured extends Schema.TaggedError<SilpoNotConfigured>()(
  "SilpoNotConfigured",
  {},
  { httpApiStatus: 503 }
) {}

/** A request about the Silpo connection failed, at Silpo or in refood's own store. */
export class SilpoOAuthUnavailable extends Schema.TaggedError<SilpoOAuthUnavailable>()(
  "SilpoOAuthUnavailable",
  { failure: ServiceCause },
  { httpApiStatus: 502 }
) {}

/** The Member has no SilpoConnection of their own to share. */
export class SilpoOwnNotConnected extends Schema.TaggedError<SilpoOwnNotConnected>()(
  "SilpoOwnNotConnected",
  {},
  { httpApiStatus: 404 }
) {}

/** Another Member of the Household already shares their Silpo cart with it. */
export class SilpoSharedConflict extends Schema.TaggedError<SilpoSharedConflict>()(
  "SilpoSharedConflict",
  {},
  { httpApiStatus: 409 }
) {}

/** What Profile and Plan show for Silpo: whether Silpo is configured, the Member's own connection, and the Household's shared cart. */
export const SilpoStatusView = Schema.Struct({
  configured: Schema.Boolean,
  own: Schema.OptionFromNullOr(SilpoConnection),
  householdShared: Schema.OptionFromNullOr(SilpoConnection)
})
export type SilpoStatusView = typeof SilpoStatusView.Type

export const SilpoConnectView = Schema.Struct({
  authorizationUrl: Schema.String
})
export type SilpoConnectView = typeof SilpoConnectView.Type

/**
 * How connecting a Silpo account ended. `GET /silpo/callback` sends the browser back to `returnTo`
 * with this in the `silpo` query parameter. `expired` also covers a callback that does not belong
 * to the Member's session, and then the browser goes to `/profile`.
 */
export const SilpoReturn = Schema.Literals(["connected", "declined", "expired", "failed"])
export type SilpoReturn = typeof SilpoReturn.Type

/**
 * A Member's Silpo connection: its status, connecting, sharing the cart with the Household, and
 * disconnecting. `connect` answers with the address to send the browser to, and `returnTo` is a
 * path of this app, `/profile` when it is absent or is not one.
 */
export class SilpoGroup extends HttpApiGroup.make("silpo")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      success: SilpoStatusView,
      error: [HouseholdRequired, SilpoOAuthUnavailable]
    }),
    HttpApiEndpoint.post("connect", "/connect", {
      payload: Schema.Struct({ returnTo: Schema.optionalKey(Schema.String) }),
      success: SilpoConnectView,
      error: [HouseholdRequired, SilpoNotConfigured, SilpoOAuthUnavailable]
    }),
    HttpApiEndpoint.put("setShared", "/sharing", {
      payload: Schema.Struct({ shared: Schema.Boolean }),
      success: SilpoStatusView,
      error: [HouseholdRequired, SilpoNotConfigured, SilpoOwnNotConnected, SilpoSharedConflict, SilpoOAuthUnavailable]
    }),
    HttpApiEndpoint.delete("disconnect", "/connection", {
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, SilpoOAuthUnavailable]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/silpo") {}
