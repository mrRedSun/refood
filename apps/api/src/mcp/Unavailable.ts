import { CatalogueUnavailable, RecipeCatalogue, RecipeTranslator, TranslationUnavailable } from "@refood/domain"
import { ImportJobs } from "@refood/mcp-server"
import { Effect, Layer } from "effect"

/**
 * Stand-ins for what this deployment cannot do yet: importing needs the model pipeline wired into
 * `ImportJobs`, and the Food.com catalogue its file. Each tool that needs one answers with a typed
 * failure. Silpo is `SilpoLive` and translation is `TranslationsLive`.
 */
export const UnavailableFeatures = Layer.mergeAll(
  ImportJobs.unavailable,
  Layer.succeed(RecipeCatalogue, {
    search: () => Effect.fail(new CatalogueUnavailable({ cause: "not configured" }))
  })
)

/** Stand-in translator for tests that do not exercise translation. */
export const UnavailableTranslator = Layer.succeed(RecipeTranslator, {
  version: "none",
  translate: () => Effect.fail(new TranslationUnavailable({ cause: "not configured" }))
})
