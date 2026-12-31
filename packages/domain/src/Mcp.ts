import { Schema } from "effect"
import { McpGrantId, PersonalTokenId } from "./Ids.ts"

/**
 * What an MCP client or personal token may do. `silpo:cart` covers cart writes, apart from the
 * Recipe scopes. `refood:destructive` covers destructive tools and KitchenNote writes for outside
 * clients, and the consent screen offers it unticked.
 */
export const McpScope = Schema.Literals([
  "recipes:read",
  "recipes:write",
  "plan:read",
  "plan:write",
  "household:read",
  "kitchen-notes:write",
  "import",
  "silpo:cart",
  "refood:destructive"
])
export type McpScope = typeof McpScope.Type

export const mcpScopes: readonly McpScope[] = McpScope.literals

/** A client a Member has connected: one consent, with the tokens issued under it. */
export const ConnectedClient = Schema.Struct({
  id: McpGrantId,
  clientName: Schema.String,
  clientHost: Schema.String,
  scopes: Schema.Array(McpScope),
  createdAt: Schema.DateTimeUtcFromString
})
export type ConnectedClient = typeof ConnectedClient.Type

/** A personal token as its Member sees it. The secret is shown only once, when it is made. */
export const PersonalToken = Schema.Struct({
  id: PersonalTokenId,
  name: Schema.String,
  scopes: Schema.Array(McpScope),
  createdAt: Schema.DateTimeUtcFromString,
  expiresAt: Schema.DateTimeUtcFromString
})
export type PersonalToken = typeof PersonalToken.Type

export const NewPersonalToken = Schema.Struct({
  name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  scopes: Schema.NonEmptyArray(McpScope),
  expiresInDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))
})
export type NewPersonalToken = typeof NewPersonalToken.Type

export const CreatedPersonalToken = Schema.Struct({ token: PersonalToken, secret: Schema.NonEmptyString })
export type CreatedPersonalToken = typeof CreatedPersonalToken.Type

/** No personal token or connected client of the caller has this id. */
export class McpAccessNotFound extends Schema.TaggedError<McpAccessNotFound>()(
  "McpAccessNotFound",
  {},
  { httpApiStatus: 404 }
) {}
