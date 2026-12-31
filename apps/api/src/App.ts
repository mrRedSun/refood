import { ModelProviderLive, ModelProviderSettings, RecipeTranslatorLive } from "@refood/agent"
import {
  DatabaseLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import { Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ApiRoutes } from "./http/ApiHandlers.ts"
import { RecipeAccess } from "./http/RecipeHandlers.ts"
import { RecipeTranslations, TranslationCacheAccess } from "./RecipeTranslations.ts"
import { TranslationLimiter } from "./TranslationLimiter.ts"
import { PageRoutes } from "./http/Pages.ts"
import { SecurityMiddleware } from "./http/Security.ts"
import { OidcClient } from "./oidc/OidcClient.ts"
import { ApiSettings } from "./Settings.ts"
import { WebSessions } from "./WebSessions.ts"

/**
 * Every route the api serves, with the origin check and security headers around them. It needs
 * the repositories, the OIDC client and the settings, so tests can give it fakes.
 */
export const AppRoutes = Layer.mergeAll(ApiRoutes, PageRoutes, SecurityMiddleware).pipe(
  Layer.provide(WebSessions.layer)
)

/** The repositories on Postgres, migrated before the first request. */
export const RepositoriesLive = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  TelegramLinkRepositoryLive,
  RecipeAccess.layer,
  TranslationCacheAccess.layer
).pipe(Layer.provide(Layer.merge(DatabaseLive, SecureRandom.layerWebCrypto)))

/**
 * Reading Recipes in the other language: the translator on the configured model, the cache and
 * the rate limit. It needs an `HttpClient`, the cache access and secure randomness.
 */
export const TranslationsLive = RecipeTranslations.layer.pipe(
  Layer.provide(Layer.mergeAll(RecipeTranslatorLive, TranslationLimiter.layer)),
  Layer.provide(ModelProviderLive),
  Layer.provide(ModelProviderSettings.layer)
)

/** The live services behind `AppRoutes`, read from the environment. */
export const ServicesLive = TranslationsLive.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      OidcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      RepositoriesLive,
      SecureRandom.layerWebCrypto
    )
  ),
  Layer.provideMerge(ApiSettings.layer)
)
