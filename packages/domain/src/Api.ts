import { Context, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity
} from "effect/http-api"
import { Household, MemberProfile } from "./Household.ts"
import { HouseholdId, InviteId, McpGrantId, MemberId, PersonalTokenId } from "./Ids.ts"
import { CreatedInvite, HouseholdInvite, TokenRefusal } from "./Invite.ts"
import { Locale } from "./Locale.ts"
import { ConnectedClient, CreatedPersonalToken, McpAccessNotFound, NewPersonalToken, PersonalToken } from "./Mcp.ts"

/** The answer to a health check. */
export const Health = Schema.Struct({ status: Schema.Literal("ok") })
export type Health = typeof Health.Type

/** Endpoints that need no Member: health only, for now. */
export class SystemGroup extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/health", { success: Health })
) {}

/**
 * The signed-in Member, as the session names them. A Member exists from their first sign-in, and
 * belongs to a Household once they create one or accept an invite.
 */
export const SignedInMember = Schema.Struct({
  id: MemberId,
  displayName: Schema.NonEmptyString,
  locale: Locale,
  householdId: Schema.OptionFromNullOr(HouseholdId)
})
export type SignedInMember = typeof SignedInMember.Type

/** The Member a request's session belongs to, provided by `SessionAuth`. */
export class CurrentMember extends Context.Service<CurrentMember, SignedInMember>()("@refood/domain/CurrentMember") {}

/** The request has no valid session. The web app sends the Member to `/auth/login`. */
export class SignInRequired extends Schema.TaggedError<SignInRequired>()(
  "SignInRequired",
  {},
  { httpApiStatus: 401 }
) {}

/** The endpoint acts on the Member's Household, and they have none yet. */
export class HouseholdRequired extends Schema.TaggedError<HouseholdRequired>()(
  "HouseholdRequired",
  {},
  { httpApiStatus: 409 }
) {}

/** A Member belongs to one Household at a time, so they cannot create or join another. */
export class AlreadyInHousehold extends Schema.TaggedError<AlreadyInHousehold>()(
  "AlreadyInHousehold",
  {},
  { httpApiStatus: 409 }
) {}

/** No invite of the caller's Household has this id. */
export class InviteNotFound extends Schema.TaggedError<InviteNotFound>()(
  "InviteNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** An invite that was used, revoked or has expired. */
export class InviteUnusable extends Schema.TaggedError<InviteUnusable>()(
  "InviteUnusable",
  { reason: TokenRefusal },
  { httpApiStatus: 410 }
) {}

/** The session cookie. `__Host-` keeps it to this exact origin, over HTTPS, for every path. */
export const sessionCookie = HttpApiSecurity.apiKey({ in: "cookie", key: "__Host-refood_session" })

/** Resolves the session cookie to the `CurrentMember`, or refuses the request with `SignInRequired`. */
export class SessionAuth extends HttpApiMiddleware.Service<SessionAuth, { provides: CurrentMember }>()(
  "@refood/domain/SessionAuth",
  { security: { session: sessionCookie }, error: SignInRequired }
) {}

/** Sign-out and the signed-in Member. Signing in itself is a browser redirect, outside this contract. */
export class AuthGroup extends HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("me", "/me", { success: SignedInMember }).middleware(SessionAuth),
    HttpApiEndpoint.post("signOut", "/sign-out", { success: HttpApiSchema.NoContent })
  )
  .prefix("/auth") {}

/** The Member's Household and the Members in it. Nobody's body data is part of this. */
export const HouseholdView = Schema.Struct({
  household: Household,
  members: Schema.Array(MemberProfile)
})
export type HouseholdView = typeof HouseholdView.Type

/** A Household name as a Member types it: surrounding spaces are dropped. */
export const HouseholdName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(80))

export class HouseholdsGroup extends HttpApiGroup.make("households")
  .add(
    HttpApiEndpoint.post("create", "/", {
      payload: Schema.Struct({ name: HouseholdName }),
      success: HouseholdView.pipe(HttpApiSchema.status(201)),
      error: AlreadyInHousehold
    }),
    HttpApiEndpoint.get("current", "/current", { success: HouseholdView, error: HouseholdRequired }),
    HttpApiEndpoint.post("createInvite", "/current/invites", {
      success: CreatedInvite.pipe(HttpApiSchema.status(201)),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("listInvites", "/current/invites", {
      success: Schema.Array(HouseholdInvite),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.delete("revokeInvite", "/current/invites/:id", {
      params: { id: InviteId },
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, InviteNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/households") {}

/** The Member's MCP access, for Profile: connected clients and personal tokens. */
export class McpAccessGroup extends HttpApiGroup.make("mcpAccess")
  .add(
    HttpApiEndpoint.get("listClients", "/clients", { success: Schema.Array(ConnectedClient) }),
    HttpApiEndpoint.delete("revokeClient", "/clients/:id", {
      params: { id: McpGrantId },
      success: HttpApiSchema.NoContent,
      error: McpAccessNotFound
    }),
    HttpApiEndpoint.get("listTokens", "/tokens", { success: Schema.Array(PersonalToken) }),
    HttpApiEndpoint.post("createToken", "/tokens", {
      payload: NewPersonalToken,
      success: CreatedPersonalToken.pipe(HttpApiSchema.status(201))
    }),
    HttpApiEndpoint.delete("revokeToken", "/tokens/:id", {
      params: { id: PersonalTokenId },
      success: HttpApiSchema.NoContent,
      error: McpAccessNotFound
    })
  )
  .middleware(SessionAuth)
  .prefix("/mcp-access") {}

/**
 * The `HttpApi` contract shared by `apps/api`, which serves it, and `apps/web`, which derives its
 * client from it. Later slices add their groups here. Browser pages that `apps/api` renders itself
 * (sign-in redirects and confirm pages) are routes of the app, not part of this contract.
 */
export class RefoodApi extends HttpApi.make("refood")
  .add(SystemGroup)
  .add(AuthGroup)
  .add(HouseholdsGroup)
  .add(McpAccessGroup) {}
