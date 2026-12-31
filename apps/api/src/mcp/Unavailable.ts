import { CatalogueUnavailable, RecipeCatalogue, RecipeTranslator, TranslationUnavailable } from "@refood/domain"
import { ImportJobs } from "@refood/mcp-server"
import { Effect, Layer } from "effect"

/**
 * Stand-ins for what this deployment cannot do yet: importing and translating need the agent's
 * model provider (issue #19), and the Food.com catalogue its file. Each tool that needs one answers
 * with a typed failure. Silpo is `SilpoLive`.
 */
export const UnavailableFeatures = Layer.mergeAll(
  ImportJobs.unavailable,
  Layer.succeed(RecipeCatalogue, {
    search: () => Effect.fail(new CatalogueUnavailable({ cause: "not configured" }))
  }),
  Layer.succeed(RecipeTranslator, {
    version: "none",
    translate: () => Effect.fail(new TranslationUnavailable({ cause: "not configured" }))
  })
)
