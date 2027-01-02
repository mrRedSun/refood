import { NodeFileSystem, NodeHttpServer, NodeServices } from "@effect/platform-node"
import {
  AgentRuntime,
  TurnLimiter,
  ChefEngineSettings,
  ClaudeCode,
  ModelProviderLive,
  ModelProviderSettings,
  RecipeTranslatorLive
} from "@refood/agent"
import {
  AttachedDatabaseLive,
  ChatPhotoRepository,
  ChatThreadRepositoryLive,
  ChatThreadStoreLive,
  ChefModelSourceLive,
  HouseholdContextSourceLive,
  HouseholdRepositoryLive,
  ImportJobStoreLive,
  KnownFoodsLive,
  PhotoLookupStoreLive,
  PhotoSourceAnswersLive,
  PhotoSourcePausesLive,
  SuggestionStoreLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "@refood/importer"
import {
  CatalogueLive,
  ChatPhotoFilesLive,
  DishPhotosLive,
  HouseholdData,
  ImporterLive,
  ImportJobs,
  McpTools,
  mediaConfig,
  MediaSettings,
  MediaStore,
  PlanningAccess,
  RecipePhotos,
  SilpoClientLive
} from "@refood/mcp-server"
import { type Config, Duration, Effect, Layer } from "effect"
import type { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, type HttpClient, HttpRouter } from "effect/http"
import { createServer } from "node:http"
import { CardPhotosLive, ChatAgentLive, CulinaryAssistantLive, HouseholdWritesLive } from "./Adapters.ts"
import { Bot } from "./Bot.ts"
import { Chats } from "./Chat.ts"
import { HealthRoutes, PollHealth } from "./Health.ts"
import { Imports } from "./Import.ts"
import { Lanes } from "./Lanes.ts"
import { Linking } from "./Linking.ts"
import { Identity, poll } from "./Poller.ts"
import { BotSettings } from "./Settings.ts"
import { TelegramApiLive } from "./telegram/TelegramApi.ts"

/**
 * Everything between an update and its replies. It needs Telegram, the database services, an
 * `ImportJob`, a file system, the agent ports and the settings, so tests can give it fakes.
 */
export const BotServices = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* BotSettings
    const identity = yield* Identity
    const linking = Linking.layerWith({
      publicUrl: settings.publicUrl,
      botUsername: Effect.map(identity.get, (bot) => bot.username),
      checkEvery: Duration.seconds(3)
    })
    return Bot.layer.pipe(
      Layer.provide(Layer.mergeAll(Imports.layer, Chats.layer)),
      Layer.provide([Lanes.layer, linking])
    )
  })
)

/** The model, given its settings, an `HttpClient` and secure randomness. */
type ModelLayer = Layer.Layer<
  LanguageModel.LanguageModel,
  never,
  ModelProviderSettings | HttpClient.HttpClient | SecureRandom.SecureRandom
>

/** What `agentWith` swaps for a test: each way out to the internet. */
export interface AgentParts {
  /** The model behind the agent, group questions, imports and translations. */
  readonly model: ModelLayer
  /** Fetches the links people supply: pages and images. */
  readonly fetcher: Layer.Layer<GuardedFetch, Config.ConfigError>
  /** The HTTP client toward Silpo's authorization server and MCP endpoint. */
  readonly silpoHttp: Layer.Layer<HttpClient.HttpClient>
  /** The HTTP client toward the freely licensed photo sources. */
  readonly photoHttp: Layer.Layer<HttpClient.HttpClient>
}

/** The images on the volume the api serves them from, and the dish photo finder. */
const mediaWith = (photoHttp: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const media = yield* mediaConfig
      const settings = Layer.succeed(MediaSettings, media)
      return Layer.mergeAll(
        settings,
        MediaStore.layer.pipe(Layer.provide(settings)),
        PhotoSearch.layer.pipe(
          Layer.provide([
            photoHttp,
            Layer.succeed(PhotoSearchSettings, media),
            PhotoSourcePausesLive.pipe(Layer.provide(AttachedDatabaseLive)),
            PhotoSourceAnswersLive.pipe(Layer.provide(AttachedDatabaseLive))
          ])
        )
      )
    })
  )

/**
 * The repositories on the database the api migrates, which this process only attaches to, and what
 * else needs the database.
 */
const storesWith = (media: ReturnType<typeof mediaWith>) =>
  Layer.mergeAll(
    TelegramLinkRepositoryLive,
    ChatThreadStoreLive,
    ChatThreadRepositoryLive,
    ChefModelSourceLive,
    HouseholdContextSourceLive,
    ImportJobStoreLive,
    SilpoClientLive,
    SuggestionStoreLive,
    ChatPhotoFilesLive.pipe(Layer.provide([media, ChatPhotoRepository.layer])),
    KnownFoodsLive,
    Layer.merge(DishPhotosLive, RecipePhotos.layer).pipe(Layer.provide([media, PhotoLookupStoreLive])),
    PlanningAccess.layer.pipe(Layer.provide([HouseholdRepositoryLive, KnownFoodsLive])),
    HouseholdData.layer
  ).pipe(Layer.provide(Layer.merge(AttachedDatabaseLive, SecureRandom.layerWebCrypto)))

/** The chef the api runs, on the engine `REFOOD_CHEF_ENGINE` names, with each Member's turn limit. */
const ChefLive = Layer.merge(
  AgentRuntime.layer.pipe(
    Layer.provide([ChefEngineSettings.layer.pipe(Layer.provide(NodeFileSystem.layer)), ClaudeCode.layer])
  ),
  TurnLimiter.layer
)

/**
 * The bot's ports over the same agent, tool surface, threads and stores as the api. Configuration
 * (`DATABASE_URL`, `MODEL_*`, `SILPO_*`, `REFOOD_*`) comes from the current `ConfigProvider`.
 */
export const agentWith = (parts: AgentParts) => {
  const media = mediaWith(parts.photoHttp)
  return Layer.mergeAll(ChatAgentLive, CulinaryAssistantLive, HouseholdWritesLive, CardPhotosLive).pipe(
    Layer.provideMerge(ChefLive),
    Layer.provideMerge(McpTools.layer),
    Layer.provideMerge(Layer.mergeAll(ImportJobs.layerFor("bot"), RecipeTranslatorLive)),
    // One importer for the bot's own imports and the agent's, so videos share one limit.
    Layer.provideMerge(ImporterLive),
    Layer.provideMerge(
      Layer.mergeAll(
        storesWith(media).pipe(Layer.provide(parts.silpoHttp)),
        media,
        CatalogueLive,
        parts.model.pipe(Layer.provideMerge(ModelProviderSettings.layer), Layer.provide(FetchHttpClient.layer))
      )
    ),
    Layer.provideMerge(Layer.mergeAll(parts.fetcher, SecureRandom.layerWebCrypto))
  )
}

const Agent = agentWith({
  model: ModelProviderLive,
  fetcher: GuardedFetch.layerLive,
  silpoHttp: FetchHttpClient.layer,
  photoHttp: FetchHttpClient.layer
})

const Telegram = Layer.unwrap(Effect.map(Effect.service(BotSettings), (settings) => TelegramApiLive(settings)))

const Health = Layer.unwrap(
  Effect.map(Effect.service(BotSettings), (settings) =>
    HttpRouter.serve(HealthRoutes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port: settings.healthPort, host: "0.0.0.0" }))
    )
  )
)

/** The line the container smoke test waits for, logged once every layer is built. */
const StartLine = Layer.effectDiscard(Effect.logInfo("refood bot started"))

/**
 * The bot: the health endpoint and the long poll, until interrupted. Interrupting it, as SIGTERM
 * does, interrupts every running job, which each end their status message.
 */
export const main = poll.pipe(
  Effect.provide(
    Layer.merge(Health, StartLine).pipe(
      Layer.provideMerge(BotServices),
      Layer.provideMerge(PollHealth.layer),
      Layer.provideMerge(Identity.layer),
      Layer.provideMerge(Agent),
      Layer.provideMerge(Telegram.pipe(Layer.provide(FetchHttpClient.layer))),
      Layer.provideMerge(Layer.merge(BotSettings.layer, NodeServices.layer))
    )
  )
)
