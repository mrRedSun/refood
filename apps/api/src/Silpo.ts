import { SilpoAuthAttemptRepositoryLive } from "@refood/db"
import { SilpoClientOff, SilpoClientSources, whenSilpoConfigured } from "@refood/mcp-server"
import { SilpoClient } from "@refood/silpo"
import { Layer } from "effect"
import { SilpoAccounts } from "./SilpoAccounts.ts"

/** Silpo switched off: the cart and the account both answer that there is none. */
export const SilpoDisabled = Layer.merge(SilpoClientOff, SilpoAccounts.disabled)

const SilpoEnabled = SilpoAccounts.layer.pipe(
  Layer.provideMerge(SilpoClient.layer),
  Layer.provide([SilpoClientSources, SilpoAuthAttemptRepositoryLive])
)

/**
 * The live Silpo client and accounts where Silpo is configured; otherwise the disabled ones. Needs
 * the database, the api's settings and an `HttpClient`.
 */
export const SilpoLive = whenSilpoConfigured(SilpoEnabled, SilpoDisabled)
