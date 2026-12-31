import { SilpoConnectionStoreLive, SilpoRefreshLockLive } from "@refood/db"
import { SilpoClientStore, SilpoStoreUnavailable } from "@refood/domain"
import { SilpoClient, SilpoNotConnected, SilpoSettings } from "@refood/silpo"
import { Config, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"

/** Only connecting an account reads this, and no endpoint does that yet; it brings the table. */
const NoClientStore = Layer.succeed(
  SilpoClientStore,
  SilpoClientStore.of({
    get: () => Effect.fail(new SilpoStoreUnavailable({ cause: "no client store" })),
    saveIfAbsent: () => Effect.fail(new SilpoStoreUnavailable({ cause: "no client store" }))
  })
)

/** Without Silpo settings nobody can have connected, so every cart call says so. */
export const SilpoDisabled = Layer.succeed(
  SilpoClient,
  SilpoClient.of({
    startAuthorization: () => Effect.die(new Error("Silpo is not configured")),
    completeAuthorization: () => Effect.die(new Error("Silpo is not configured")),
    cartConnection: () => Effect.fail(new SilpoNotConnected()),
    withSession: () => Effect.fail(new SilpoNotConnected()),
    setShared: () => Effect.fail(new SilpoNotConnected()),
    disconnect: () => Effect.void,
    reencryptTokens: () => Effect.succeed(false)
  })
)

const SilpoEnabled = SilpoClient.layer.pipe(
  Layer.provide([
    SilpoSettings.layerConfig,
    SilpoConnectionStoreLive,
    SilpoRefreshLockLive({ lockTimeout: "5000 ms" }),
    NoClientStore,
    FetchHttpClient.layer
  ])
)

/**
 * The live Silpo client when `SILPO_TOKEN_KEYS` is set, and then every Silpo setting must be valid;
 * otherwise the disabled one. Needs the database.
 */
export const SilpoLive = Layer.unwrap(
  Effect.map(Config.option(Config.Redacted("SILPO_TOKEN_KEYS")), (keys) =>
    Option.isSome(keys) ? SilpoEnabled : SilpoDisabled
  )
)
