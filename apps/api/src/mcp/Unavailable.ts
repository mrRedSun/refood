import { CatalogueUnavailable, RecipeCatalogue, RecipeTranslator, TranslationUnavailable } from "@refood/domain"
import { ImportJobs } from "@refood/mcp-server"
import { SilpoClient, SilpoUnavailable } from "@refood/silpo"
import { Effect, Layer } from "effect"

const silpoDown = Effect.fail(new SilpoUnavailable({ reason: "Registration" }))

/**
 * Stand-ins for what this deployment cannot do yet: importing and translating need the agent's
 * model provider (issue #19), the Food.com catalogue its pull request, and Silpo its stores and
 * settings. Each tool that needs one answers with a typed failure.
 */
export const UnavailableFeatures = Layer.mergeAll(
  ImportJobs.unavailable,
  Layer.succeed(RecipeCatalogue, {
    search: () => Effect.fail(new CatalogueUnavailable({ cause: "not configured" }))
  }),
  Layer.succeed(RecipeTranslator, {
    version: "none",
    translate: () => Effect.fail(new TranslationUnavailable({ cause: "not configured" }))
  }),
  Layer.succeed(SilpoClient, {
    startAuthorization: () => silpoDown,
    completeAuthorization: () => silpoDown,
    cartConnection: () => silpoDown,
    withSession: () => silpoDown,
    setShared: () => silpoDown,
    disconnect: () => silpoDown,
    reencryptTokens: () => silpoDown
  })
)
