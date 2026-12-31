import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { ModelProviderLive, ModelProviderSettings } from "@refood/agent"
import { DatabaseLive, TelegramLinkRepositoryLive } from "@refood/db"
import { GuardedFetch, ImportJob, VideoCollector, videoConfig } from "@refood/importer"
import { Duration, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { createServer } from "node:http"
import { CulinaryAssistantLive, EmptyRecipeCatalogue, HouseholdWritesLive, UnwiredChatAgent } from "./Adapters.ts"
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
    return Bot.layer.pipe(Layer.provide(Layer.mergeAll(Lanes.layer, linking, Imports.layer, Chats.layer)))
  })
)

const Telegram = Layer.unwrap(Effect.map(Effect.service(BotSettings), (settings) => TelegramApiLive(settings)))

const Database = Layer.mergeAll(TelegramLinkRepositoryLive, HouseholdWritesLive).pipe(
  Layer.provide(Layer.merge(DatabaseLive, SecureRandom.layerWebCrypto))
)

const Model = ModelProviderLive.pipe(
  Layer.provide(Layer.mergeAll(ModelProviderSettings.layer, FetchHttpClient.layer, SecureRandom.layerWebCrypto))
)

const Collector = Layer.unwrap(Effect.map(videoConfig, (settings) => VideoCollector.layerWith(settings)))

const Importer = ImportJob.layer.pipe(
  Layer.provide(Layer.mergeAll(GuardedFetch.layerLive, Collector, EmptyRecipeCatalogue))
)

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
      Layer.provideMerge(Layer.mergeAll(UnwiredChatAgent, CulinaryAssistantLive, Database, Importer)),
      Layer.provideMerge(Layer.mergeAll(Model, Telegram.pipe(Layer.provide(FetchHttpClient.layer)))),
      Layer.provideMerge(Layer.merge(BotSettings.layer, NodeServices.layer))
    )
  )
)
