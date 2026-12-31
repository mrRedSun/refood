import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { AgentRuntime, ModelProviderLive, ModelProviderSettings, RecipeTranslatorLive } from "@refood/agent"
import {
  AttachedDatabaseLive,
  ChatThreadRepositoryLive,
  ChatThreadStoreLive,
  HouseholdContextSourceLive,
  HouseholdRepositoryLive,
  ImportJobStoreLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import { GuardedFetch } from "@refood/importer"
import {
  CatalogueLive,
  HouseholdData,
  ImporterLive,
  ImportJobs,
  McpTools,
  PlanningAccess,
  SilpoClientLive
} from "@refood/mcp-server"
import { type Config, Duration, Effect, Layer } from "effect"
import type { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, type HttpClient, HttpRouter } from "effect/http"
import { createServer } from "node:http"
import { ChatAgentLive, CulinaryAssistantLive, HouseholdWritesLive } from "./Adapters.ts"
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
}

/**
 * The repositories on the database the api migrates, which this process only attaches to, and what
 * else needs the database.
 */
const StoresLive = Layer.mergeAll(
  TelegramLinkRepositoryLive,
  ChatThreadStoreLive,
  ChatThreadRepositoryLive,
  HouseholdContextSourceLive,
  ImportJobStoreLive,
  SilpoClientLive,
  PlanningAccess.layer.pipe(Layer.provide(HouseholdRepositoryLive)),
  HouseholdData.layer
).pipe(Layer.provide(Layer.merge(AttachedDatabaseLive, SecureRandom.layerWebCrypto)))

/**
 * The bot's ports over the same agent, tool surface, threads and stores as the api. Configuration
 * (`DATABASE_URL`, `MODEL_*`, `SILPO_*`, `REFOOD_*`) comes from the current `ConfigProvider`.
 */
export const agentWith = (parts: AgentParts) =>
  Layer.mergeAll(ChatAgentLive, CulinaryAssistantLive, HouseholdWritesLive).pipe(
    Layer.provideMerge(AgentRuntime.layer),
    Layer.provideMerge(McpTools.layer),
    Layer.provideMerge(Layer.mergeAll(ImportJobs.layerFor("bot"), RecipeTranslatorLive)),
    // One importer for the bot's own imports and the agent's, so videos share one limit.
    Layer.provideMerge(ImporterLive),
    Layer.provideMerge(
      Layer.mergeAll(
        StoresLive.pipe(Layer.provide(parts.silpoHttp)),
        CatalogueLive,
        parts.model.pipe(Layer.provideMerge(ModelProviderSettings.layer), Layer.provide(FetchHttpClient.layer))
      )
    ),
    Layer.provideMerge(Layer.mergeAll(parts.fetcher, SecureRandom.layerWebCrypto))
  )

const Agent = agentWith({
  model: ModelProviderLive,
  fetcher: GuardedFetch.layerLive,
  silpoHttp: FetchHttpClient.layer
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
