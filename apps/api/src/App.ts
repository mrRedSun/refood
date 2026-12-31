import {
  DatabaseLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  McpAuthRepositoryLive,
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive
} from "@refood/db"
import { GuardedFetch } from "@refood/importer"
import { HouseholdData, PlanningAccess } from "@refood/mcp-server"
import { Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ApiRoutes } from "./http/ApiHandlers.ts"
import { RecipeAccess } from "./http/RecipeHandlers.ts"
import { PageRoutes } from "./http/Pages.ts"
import { SecurityMiddleware } from "./http/Security.ts"
import { McpClients } from "./mcp/Clients.ts"
import { McpEndpoint } from "./mcp/Endpoint.ts"
import { McpTokens } from "./mcp/McpTokens.ts"
import { McpRoutes } from "./mcp/Routes.ts"
import { UnavailableFeatures } from "./mcp/Unavailable.ts"
import { OidcClient } from "./oidc/OidcClient.ts"
import { SilpoLive } from "./Silpo.ts"
import { ApiSettings } from "./Settings.ts"
import { WebSessions } from "./WebSessions.ts"

/**
 * Every route the api serves, with the origin check and security headers around them. It needs
 * the repositories, the OIDC client and the settings, so tests can give it fakes.
 */
export const AppRoutes = Layer.mergeAll(ApiRoutes, PageRoutes, McpRoutes, McpEndpoint, SecurityMiddleware).pipe(
  Layer.provide([WebSessions.layer, McpClients.layer, McpTokens.layer])
)

/** The repositories on Postgres, migrated before the first request. */
export const RepositoriesLive = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  McpAuthRepositoryLive,
  RecipeAccess.layer,
  SilpoLive,
  PlanningAccess.layer.pipe(Layer.provide(HouseholdRepositoryLive)),
  HouseholdData.layer
).pipe(Layer.provide(DatabaseLive))

/** The live services behind `AppRoutes`, read from the environment. */
export const ServicesLive = Layer.mergeAll(
  OidcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  RepositoriesLive,
  GuardedFetch.layerLive,
  UnavailableFeatures,
  SecureRandom.layerWebCrypto
).pipe(Layer.provideMerge(ApiSettings.layer))
