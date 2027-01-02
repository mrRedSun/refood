import { NodeFileSystem, NodeHttpServer, NodeServices } from "@effect/platform-node"
import {
  AgentRuntime,
  AskChef,
  ChefEngineSettings,
  ClaudeCode,
  FoodEstimatorLive,
  PantryTeller,
  ModelProviderLive,
  ModelProviderSettings,
  ProductMatcherLive,
  RunningTurns,
  RecipeTranslatorLive,
  TurnLimiter
} from "@refood/agent"
import {
  AvatarRepositoryLive,
  ChatPhotoRepository,
  ChatThreadRepositoryLive,
  ChatThreadStoreLive,
  ChefModelRepositoryLive,
  ChefModelSourceLive,
  CookingTimerRepositoryLive,
  DatabaseLive,
  HouseholdContextSourceLive,
  HouseholdRepositoryLive,
  ImportJobStoreLive,
  InviteRepositoryLive,
  KnownFoodsLive,
  McpAuthRepositoryLive,
  MemberRepositoryLive,
  PhotoLookupStoreLive,
  PhotoSourceAnswersLive,
  PhotoSourcePausesLive,
  PushSubscriptionRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  PantryPhotoStoreLive,
  WeekDraftStoreLive,
  SuggestionStoreLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "@refood/importer"
import {
  CatalogueLive,
  DishPhotosLive,
  HouseholdData,
  ImporterLive,
  ImportJobs,
  McpTools,
  PhotoRetries,
  RecipePhotos,
  MediaSettings,
  ChatPhotoFilesLive,
  MediaStore,
  PlanningAccess
} from "@refood/mcp-server"
import { type Config, Duration, Effect, Layer, Path } from "effect"
import type { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, type HttpClient, HttpRouter, HttpServer } from "effect/http"
import { createServer } from "node:http"
import { FoodEstimateSchedule } from "./FoodEstimates.ts"
import { Faults } from "./health/Faults.ts"
import { probesWith } from "./health/Probes.ts"
import { ServiceHealthRoutes } from "./health/ServiceHealth.ts"
import { ApiRoutes } from "./http/ApiHandlers.ts"
import { RecipeAccess } from "./http/RecipeHandlers.ts"
import { AvatarSweepSchedule, ChatPhotoSweepSchedule, PurgeSchedule } from "./Purge.ts"
import { RecipeTranslations, TranslationCacheAccess } from "./RecipeTranslations.ts"
import { TranslationLimiter } from "./TranslationLimiter.ts"
import { answerNoticesWith } from "./push/AnswerNotices.ts"
import { AnswersSeen } from "./push/AnswersSeen.ts"
import { PushSender } from "./push/PushSender.ts"
import { timerNoticesWith } from "./push/TimerNotices.ts"
import { TimersRung } from "./push/TimersRung.ts"
import { PageRoutes } from "./http/Pages.ts"
import { SecurityMiddleware } from "./http/Security.ts"
import { SilpoRoutes } from "./http/SilpoRoutes.ts"
import { WebAppRoutes } from "./http/WebApp.ts"
import { McpClients } from "./mcp/Clients.ts"
import { McpEndpoint } from "./mcp/Endpoint.ts"
import { McpTokens } from "./mcp/McpTokens.ts"
import { McpRoutes } from "./mcp/Routes.ts"
import { MediaAccess } from "./media/MediaAccess.ts"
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
  ServiceHealthRoutes,
  PageRoutes,
  SilpoRoutes,
  McpRoutes,
  McpEndpoint,
  WebAppRoutes,
  SecurityMiddleware
).pipe(Layer.provide([WebSessions.layer, McpClients.layer, McpTokens.layer]))

const PhotoSettingsLive = Layer.effect(
  PhotoSearchSettings,
  Effect.map(Effect.service(ApiSettings), (settings) => settings.media)
)

const MediaSettingsLive = Layer.effect(
  MediaSettings,
  Effect.map(Effect.service(ApiSettings), (settings) => settings.media)
)

/** Stored images and the dish photo finder. Needs the database and the fetcher every supplied link goes through. */
const mediaWith = (photoHttp: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.mergeAll(
    MediaStore.layer.pipe(Layer.provide([NodeFileSystem.layer, Path.layer, MediaSettingsLive])),
    PhotoSearch.layer.pipe(
      Layer.provide([
        photoHttp,
        PhotoSettingsLive,
        PhotoSourcePausesLive.pipe(Layer.provide(DatabaseLive)),
        PhotoSourceAnswersLive.pipe(Layer.provide(DatabaseLive))
      ])
    )
  )

/** The repositories on Postgres, migrated before the first request, and what else needs the database. */
const repositoriesWith = (media: ReturnType<typeof mediaWith>) =>
  Layer.mergeAll(
    MemberRepositoryLive,
    SessionRepositoryLive,
    SignInAttemptRepositoryLive,
    HouseholdRepositoryLive,
    InviteRepositoryLive,
    McpAuthRepositoryLive,
    TelegramLinkRepositoryLive,
    PushSubscriptionRepositoryLive,
    CookingTimerRepositoryLive,
    ChatThreadStoreLive,
    ChatThreadRepositoryLive,
    ChefModelRepositoryLive,
    ChefModelSourceLive,
    HouseholdContextSourceLive,
    ImportJobStoreLive,
    RecipeAccess.layer,
    TranslationCacheAccess.layer,
    SilpoLive,
    SuggestionStoreLive,
    PantryPhotoStoreLive,
    WeekDraftStoreLive.pipe(Layer.provide(SuggestionStoreLive)),
    KnownFoodsLive,
    Layer.mergeAll(DishPhotosLive, PhotoRetries, RecipePhotos.layer).pipe(
      Layer.provide([media, MediaSettingsLive, PhotoLookupStoreLive])
    ),
    PlanningAccess.layer.pipe(Layer.provide([HouseholdRepositoryLive, KnownFoodsLive])),
    PhotoLookupStoreLive,
    HouseholdData.layer,
    MediaAccess.layer,
    AvatarRepositoryLive,
    ChatPhotoRepository.layer,
    ChatPhotoFilesLive.pipe(Layer.provide([media, ChatPhotoRepository.layer])),
    PurgeSchedule,
    AvatarSweepSchedule.pipe(Layer.provide([media, AvatarRepositoryLive])),
    ChatPhotoSweepSchedule.pipe(Layer.provide([media, ChatPhotoRepository.layer]))
  ).pipe(Layer.provide(Layer.merge(DatabaseLive, SecureRandom.layerWebCrypto)))

/** The model, given its settings, an `HttpClient` and secure randomness. */
export type ModelLayer = Layer.Layer<
  LanguageModel.LanguageModel,
  never,
  ModelProviderSettings | HttpClient.HttpClient | SecureRandom.SecureRandom
>

/** What `servicesWith` swaps for a test: the settings, and each way out to the internet. */
export interface ServiceParts<E> {
  /** The api's settings. `ApiSettings.layer` reads them from the environment. */
  readonly settings: Layer.Layer<ApiSettings, E>
  /** The model behind the agent, Ask Chef, imports and translations. */
  readonly model: ModelLayer
  /** Fetches the links people supply: pages, images and client metadata documents. */
  readonly fetcher: Layer.Layer<GuardedFetch, Config.ConfigError>
  /** The HTTP client toward Silpo's authorization server and MCP endpoint. */
  readonly silpoHttp: Layer.Layer<HttpClient.HttpClient>
  /** The HTTP client toward the openly licensed photo sources. */
  readonly photoHttp: Layer.Layer<HttpClient.HttpClient>
  /** The HTTP client that asks the model provider and the sign-in provider how they are. */
  readonly probeHttp: Layer.Layer<HttpClient.HttpClient>
  /** The HTTP client toward the browsers' push services. */
  readonly pushHttp: Layer.Layer<HttpClient.HttpClient>
  /** How long a page has to say that it showed an answer, before the Member is notified of it. */
  readonly seenWithin: Duration.Duration
  /** How long a browser that rang a timer has to say so, before the Member is notified of its end. */
  readonly rangWithin: Duration.Duration
}

/** The parts main.ts runs with. */
export const liveParts = {
  settings: ApiSettings.layer,
  model: ModelProviderLive,
  fetcher: GuardedFetch.layerLive,
  silpoHttp: FetchHttpClient.layer,
  photoHttp: FetchHttpClient.layer,
  probeHttp: FetchHttpClient.layer,
  pushHttp: FetchHttpClient.layer,
  // Enough for a phone's connection, and hardly a wait for who is away.
  seenWithin: Duration.seconds(5),
  // Shorter: a pot is on the stove.
  rangWithin: Duration.seconds(3)
} satisfies ServiceParts<Config.ConfigError>

/** ImportJobs over the whole importer. Needs the fetcher, the model, the catalogue and the stores. */
const ImportsLive = ImportJobs.layerFor("api").pipe(Layer.provide(ImporterLive), Layer.provide(NodeServices.layer))

/**
 * What asks the model: imports, translations with their cache and rate limit, and Ask Chef. Chat
 * turns and Ask Chef share each Member's limit.
 */
const ModelFeatures = Layer.mergeAll(
  ImportsLive,
  AskChef.layer,
  TurnLimiter.layer,
  ProductMatcherLive,
  FoodEstimatorLive,
  RecipeTranslations.layer.pipe(Layer.provideMerge(TranslationLimiter.layer), Layer.provideMerge(RecipeTranslatorLive))
)

/** The engine `REFOOD_CHEF_ENGINE` names. The chef runs on it, and the model settings say so. */
const ChefEngineLive = ChefEngineSettings.layer.pipe(Layer.provide(NodeFileSystem.layer))

const ChefLive = AgentRuntime.layer.pipe(Layer.provide(ClaudeCode.layer))

/**
 * The services behind `AppRoutes`: Postgres from `DATABASE_URL` (migrated first), the OIDC client,
 * media, the model and what uses it, Silpo and the catalogue where they are configured, and the
 * one tool surface that the agent and `/mcp` share. Configuration outside `parts.settings`
 * (`DATABASE_URL`, `MODEL_*`, `SILPO_*`, `REFOOD_*`) comes from the current `ConfigProvider`.
 */
export const servicesWith = <E>(parts: ServiceParts<E>) => {
  const media = mediaWith(parts.photoHttp)
  // Turns are built last, so they end first: what was said is kept while the database is still open.
  return RunningTurns.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ChefLive,
        PantryTeller.layer,
        AnswersSeen.layer,
        TimersRung.layer,
        PushSender.layer.pipe(Layer.provide(parts.pushHttp))
      )
    ),
    Layer.provideMerge(ChefEngineLive),
    Layer.provideMerge(McpTools.layer),
    Layer.provideMerge(probesWith(parts.silpoHttp).pipe(Layer.provide([parts.probeHttp, ModelProviderSettings.layer]))),
    Layer.provideMerge(ModelFeatures),
    Layer.provideMerge(
      Layer.mergeAll(
        repositoriesWith(media).pipe(Layer.provide(parts.silpoHttp)),
        CatalogueLive,
        media,
        OidcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
        parts.model.pipe(Layer.provideMerge(ModelProviderSettings.layer), Layer.provide(FetchHttpClient.layer))
      )
    ),
    Layer.provideMerge(Layer.mergeAll(parts.fetcher, SecureRandom.layerWebCrypto)),
    Layer.provideMerge(parts.settings),
    // Outermost, so that it hears what every layer above logs.
    Layer.provideMerge(Faults.layer)
  )
}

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
 * open requests finish, ends the turns still running, whose words so far are kept, and then closes
 * the database pool.
 */
export const makeServer = <E>(parts: ServiceParts<E>) =>
  HttpRouter.serve(AppRoutes, { disableListenLog: true }).pipe(
    Layer.merge(StartLine),
    Layer.merge(FoodEstimateSchedule),
    Layer.merge(answerNoticesWith(parts.seenWithin)),
    Layer.merge(timerNoticesWith(parts.rangWithin)),
    Layer.provideMerge(NodeServer),
    Layer.provide(servicesWith(parts))
  )

/** The api with its live services, as main.ts runs it. */
export const ServerLive = makeServer(liveParts)
