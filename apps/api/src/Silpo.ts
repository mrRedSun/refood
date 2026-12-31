import {
  SilpoAuthAttemptRepositoryLive,
  SilpoClientStoreLive,
  SilpoConnectionStoreLive,
  SilpoRefreshLockLive
} from "@refood/db"
import { SilpoClient, SilpoNotConnected, SilpoSettings } from "@refood/silpo"
import { Config, Effect, Layer, Redacted } from "effect"
import { SilpoAccounts } from "./SilpoAccounts.ts"

/** Without Silpo settings nobody can have connected, so every cart call says so. */
const NoSilpoClient = Layer.succeed(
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

/** Silpo switched off: the cart and the account both answer that there is none. */
export const SilpoDisabled = Layer.merge(NoSilpoClient, SilpoAccounts.disabled)

const SilpoEnabled = SilpoAccounts.layer.pipe(
  Layer.provideMerge(SilpoClient.layer),
  Layer.provide([
    SilpoSettings.layerConfig,
    SilpoConnectionStoreLive,
    SilpoRefreshLockLive({ lockTimeout: "5000 ms" }),
    SilpoClientStoreLive,
    SilpoAuthAttemptRepositoryLive
  ])
)

/**
 * The live Silpo client and accounts when `SILPO_TOKEN_KEYS` is set, and then every Silpo setting
 * must be valid; otherwise the disabled ones. Needs the database, the api's settings and an
 * `HttpClient`.
 */
export const SilpoLive = Layer.unwrap(
  Effect.map(
    Config.Redacted("SILPO_TOKEN_KEYS").pipe(Config.withDefault(Redacted.make(""))),
    // Compose passes an unset variable on as an empty one.
    (keys) => (Redacted.value(keys) === "" ? SilpoDisabled : SilpoEnabled)
  )
)
