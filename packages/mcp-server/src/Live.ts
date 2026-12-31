import { FoodComCatalogueLive, SilpoClientStoreLive, SilpoConnectionStoreLive, SilpoRefreshLockLive } from "@refood/db"
import { CatalogueUnavailable, RecipeCatalogue } from "@refood/domain"
import { ImportJob, VideoCollector } from "@refood/importer"
import { SilpoClient, SilpoNotConnected, SilpoSettings } from "@refood/silpo"
import { Config, Effect, Layer, Redacted } from "effect"

// The live parts behind the tool surface, which `apps/api` and `apps/bot` compose the same way.

/** Without a catalogue file: imports go ungrounded, and a tool that asks for it is told so. */
export const CatalogueOff = Layer.succeed(RecipeCatalogue, {
  search: () => Effect.fail(new CatalogueUnavailable({ cause: "not configured" }))
})

/**
 * The Food.com catalogue when `REFOOD_CATALOGUE_PATH` names its file, which must then be readable;
 * otherwise `CatalogueOff`.
 */
export const CatalogueLive = Layer.unwrap(
  Effect.map(Config.String("REFOOD_CATALOGUE_PATH").pipe(Config.withDefault("")), (path) =>
    path === "" ? CatalogueOff : FoodComCatalogueLive
  )
)

/** The importer with its video pipeline, whose limit on concurrent videos holds per instance. */
export const ImporterLive = ImportJob.layer.pipe(Layer.provide(VideoCollector.layer))

/** `on` when `SILPO_TOKEN_KEYS` is set, and then every Silpo setting must be valid; otherwise `off`. */
export const whenSilpoConfigured = <A, E1, R1, E2, R2>(on: Layer.Layer<A, E1, R1>, off: Layer.Layer<A, E2, R2>) =>
  Layer.unwrap(
    Effect.map(
      Config.Redacted("SILPO_TOKEN_KEYS").pipe(Config.withDefault(Redacted.make(""))),
      // Compose passes an unset variable on as an empty one.
      (keys): Layer.Layer<A, E1 | E2, R1 | R2> => (Redacted.value(keys) === "" ? off : on)
    )
  )

/** Without Silpo settings nobody can have connected, so every cart call says so. */
export const SilpoClientOff = Layer.succeed(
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

/** What the live `SilpoClient` reads: its settings and, from the database, the connections. */
export const SilpoClientSources = Layer.mergeAll(
  SilpoSettings.layerConfig,
  SilpoConnectionStoreLive,
  SilpoRefreshLockLive({ lockTimeout: "5000 ms" }),
  SilpoClientStoreLive
)

/** The Silpo client where Silpo is configured. Needs the database and an `HttpClient`. */
export const SilpoClientLive = whenSilpoConfigured(
  SilpoClient.layer.pipe(Layer.provide(SilpoClientSources)),
  SilpoClientOff
)
