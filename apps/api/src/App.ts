import {
  DatabaseLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive
} from "@refood/db"
import { Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ApiRoutes } from "./http/ApiHandlers.ts"
import { RecipeAccess } from "./http/RecipeHandlers.ts"
import { PageRoutes } from "./http/Pages.ts"
import { SecurityMiddleware } from "./http/Security.ts"
import { WebAppRoutes } from "./http/WebApp.ts"
import { OidcClient } from "./oidc/OidcClient.ts"
import { ApiSettings } from "./Settings.ts"
import { WebSessions } from "./WebSessions.ts"

/**
 * Every route the api serves, with the origin check and security headers around them, and the web
 * app's files when `REFOOD_WEB_DIR` is set. It needs the repositories, the OIDC client and the
 * settings, so tests can give it fakes.
 */
export const AppRoutes = Layer.mergeAll(ApiRoutes, PageRoutes, WebAppRoutes, SecurityMiddleware).pipe(
  Layer.provide(WebSessions.layer)
)

/** The repositories on Postgres, migrated before the first request. */
export const RepositoriesLive = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  RecipeAccess.layer
).pipe(Layer.provide(DatabaseLive))

/** The live services behind `AppRoutes`, read from the environment. */
export const ServicesLive = Layer.mergeAll(
  OidcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  RepositoriesLive,
  SecureRandom.layerWebCrypto
).pipe(Layer.provideMerge(ApiSettings.layer))
