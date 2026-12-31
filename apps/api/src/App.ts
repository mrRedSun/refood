import { ModelProviderLive, ModelProviderSettings, RecipeTranslatorLive } from "@refood/agent"
import {
  DatabaseLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  McpAuthRepositoryLive,
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import { NodeFileSystem } from "@effect/platform-node"
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "@refood/importer"
import { HouseholdData, PlanningAccess } from "@refood/mcp-server"
import { Effect, Layer, Path } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ApiRoutes } from "./http/ApiHandlers.ts"
import { RecipeAccess } from "./http/RecipeHandlers.ts"
import { RecipeTranslations, TranslationCacheAccess } from "./RecipeTranslations.ts"
import { TranslationLimiter } from "./TranslationLimiter.ts"
import { PageRoutes } from "./http/Pages.ts"
import { SecurityMiddleware } from "./http/Security.ts"
import { WebAppRoutes } from "./http/WebApp.ts"
import { McpClients } from "./mcp/Clients.ts"
import { McpEndpoint } from "./mcp/Endpoint.ts"
import { McpTokens } from "./mcp/McpTokens.ts"
import { McpRoutes } from "./mcp/Routes.ts"
import { UnavailableFeatures } from "./mcp/Unavailable.ts"
import { MediaAccess } from "./media/MediaAccess.ts"
import { MediaStore } from "./media/MediaStore.ts"
import { OidcClient } from "./oidc/OidcClient.ts"
import { SilpoLive } from "./Silpo.ts"
import { ApiSettings } from "./Settings.ts"
import { WebSessions } from "./WebSessions.ts"

/**
 * Every route the api serves, with the origin check and security headers around them, and the web
 * app's files when `REFOOD_WEB_DIR` is set. It needs the repositories, the media store, the photo
 * finder and fetcher, the OIDC client and the settings, so tests can give it fakes.
 */
export const AppRoutes = Layer.mergeAll(
  ApiRoutes,
  PageRoutes,
  McpRoutes,
  McpEndpoint,
  WebAppRoutes,
  SecurityMiddleware
).pipe(Layer.provide([WebSessions.layer, McpClients.layer, McpTokens.layer]))

/** The repositories on Postgres, migrated before the first request. */
export const RepositoriesLive = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  McpAuthRepositoryLive,
  TelegramLinkRepositoryLive,
  RecipeAccess.layer,
  TranslationCacheAccess.layer,
  SilpoLive,
  PlanningAccess.layer.pipe(Layer.provide(HouseholdRepositoryLive)),
  HouseholdData.layer,
  MediaAccess.layer
).pipe(Layer.provide(Layer.merge(DatabaseLive, SecureRandom.layerWebCrypto)))

/**
 * Reading Recipes in the other language: the translator on the configured model, the cache and
 * the rate limit. It needs an `HttpClient`, the cache access and secure randomness.
 */
export const TranslationsLive = RecipeTranslations.layer.pipe(
  Layer.provide(TranslationLimiter.layer),
  Layer.provideMerge(RecipeTranslatorLive),
  Layer.provide(ModelProviderLive),
  Layer.provide(ModelProviderSettings.layer)
)

const PhotoSettingsLive = Layer.effect(
  PhotoSearchSettings,
  Effect.map(Effect.service(ApiSettings), (settings) => settings.media)
)

/** Stored images, the dish photo finder, and the fetcher every supplied link goes through. */
const MediaLive = Layer.mergeAll(
  MediaStore.layer.pipe(Layer.provide([NodeFileSystem.layer, Path.layer])),
  PhotoSearch.layer.pipe(Layer.provide([FetchHttpClient.layer, GuardedFetch.layerLive, PhotoSettingsLive])),
  GuardedFetch.layerLive
)

/** The live services behind `AppRoutes`, read from the environment. */
export const ServicesLive = TranslationsLive.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      OidcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      RepositoriesLive,
      MediaLive,
      UnavailableFeatures,
      SecureRandom.layerWebCrypto
    )
  ),
  Layer.provideMerge(ApiSettings.layer)
)
