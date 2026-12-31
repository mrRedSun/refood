import { NodeFileSystem, NodeHttpServer } from "@effect/platform-node"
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
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "@refood/importer"
import { HouseholdData, PlanningAccess } from "@refood/mcp-server"
import { Effect, Layer, Path } from "effect"
import type { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, type HttpClient, HttpRouter, HttpServer } from "effect/http"
import { createServer } from "node:http"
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

/** The model behind translations, given its settings, an `HttpClient` and secure randomness. */
export type ModelLayer = Layer.Layer<
  LanguageModel.LanguageModel,
  never,
  ModelProviderSettings | HttpClient.HttpClient | SecureRandom.SecureRandom
>

/**
 * Reading Recipes in the other language: the translator on `model`, the cache and the rate limit.
 * It needs an `HttpClient`, the cache access and secure randomness.
 */
export const translationsWith = (model: ModelLayer) =>
  RecipeTranslations.layer.pipe(
    Layer.provide(TranslationLimiter.layer),
    Layer.provideMerge(RecipeTranslatorLive),
    Layer.provide(model),
    Layer.provide(ModelProviderSettings.layer)
  )

/**
 * Reading Recipes in the other language: the translator on the configured model, the cache and
 * the rate limit. It needs an `HttpClient`, the cache access and secure randomness.
 */
export const TranslationsLive = translationsWith(ModelProviderLive)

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

/** What `servicesWith` swaps: the settings and the model. main.ts uses the live ones. */
export interface ServiceParts<E> {
  /** The api's settings. `ApiSettings.layer` reads them from the environment. */
  readonly settings: Layer.Layer<ApiSettings, E>
  /** The model behind translations. `ModelProviderLive` calls the configured provider. */
  readonly model: ModelLayer
}

/**
 * The services behind `AppRoutes`: Postgres from `DATABASE_URL` (migrated first), the OIDC
 * client, media storage and photo search, secure randomness, translations on `parts.model`, and
 * `parts.settings`. The rest of the configuration (`DATABASE_URL`, `MODEL_*`) comes from the
 * current `ConfigProvider`.
 */
export const servicesWith = <E>(parts: ServiceParts<E>) =>
  translationsWith(parts.model).pipe(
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
    Layer.provideMerge(parts.settings)
  )

/** The live services behind `AppRoutes`, read from the environment. */
export const ServicesLive = servicesWith({ settings: ApiSettings.layer, model: ModelProviderLive })

const NodeServer = Layer.unwrap(
  Effect.map(Effect.service(ApiSettings), (settings) =>
    NodeHttpServer.layer(createServer, { port: settings.port, host: settings.host })
  )
)

/** The start line the container smoke test waits for, logged once the server listens. */
const StartLine = Layer.effectDiscard(
  HttpServer.addressFormattedWith((address) => Effect.logInfo(`refood api started on ${address}`))
)

/**
 * The whole api as one layer: `AppRoutes` on Node's HTTP server at the configured host and port,
 * over `servicesWith(parts)`. The server and its `HttpServer` are kept in the output, so a caller
 * can read the address it listens on. Closing the layer's scope stops accepting connections, lets
 * open requests finish, and then closes the database pool.
 */
export const makeServer = <E>(parts: ServiceParts<E>) =>
  HttpRouter.serve(AppRoutes, { disableListenLog: true }).pipe(
    Layer.merge(StartLine),
    Layer.provideMerge(NodeServer),
    Layer.provide(servicesWith(parts))
  )

/** The api with its live services, as main.ts runs it. */
export const ServerLive = makeServer({ settings: ApiSettings.layer, model: ModelProviderLive })
