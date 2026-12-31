import { HouseholdScope, makeTranslationCache, type TranslationCache } from "@refood/db"
import {
  applyRecipeText,
  hasText,
  type Locale,
  type RecipeContent,
  type RecipeId,
  type RecipeRevisionId,
  type RecipeText,
  recipeText,
  RecipeTranslator,
  type TextOrigin,
  type TranslatableField,
  translatableFields,
  TranslationFailed,
  type TranslatedRecipeView,
  type TranslationRateLimited
} from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { TranslationLimiter } from "./TranslationLimiter.ts"

/**
 * Hands out a `TranslationCache` for one request's Household, as `RecipeAccess` does for Recipes.
 */
export class TranslationCacheAccess extends Context.Service<
  TranslationCacheAccess,
  { readonly forScope: (scope: HouseholdScope["Service"]) => Effect.Effect<TranslationCache["Service"]> }
>()("@refood/api/TranslationCacheAccess") {
  static readonly layer = Layer.effect(
    TranslationCacheAccess,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return TranslationCacheAccess.of({
        forScope: (scope) =>
          makeTranslationCache.pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(HouseholdScope, scope)
          )
      })
    })
  )
}

/** One read of a RecipeRevision in a locale. The caller has checked that the revision is the Household's. */
export interface TranslationRead {
  readonly scope: HouseholdScope["Service"]
  readonly clientId: string
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly content: RecipeContent
  readonly locale: Locale
  readonly fields: readonly TranslatableField[]
}

const origins = (translated: ReadonlySet<TranslatableField>): TranslatedRecipeView["fields"] => {
  const origin = (field: TranslatableField): TextOrigin => (translated.has(field) ? "translated" : "canonical")
  return {
    title: origin("title"),
    details: origin("details"),
    ingredients: origin("ingredients"),
    steps: origin("steps")
  }
}

/**
 * Reading Recipes in the other language (docs/ARCHITECTURE.md, "Two languages"). A read in the
 * canonical language is the content as it is. Otherwise the fields asked for come from the cache,
 * and only the missing ones go to the translator, after taking one translation from the Member's
 * and the client's rate limit. Cache hits cost nothing and are never limited.
 */
export class RecipeTranslations extends Context.Service<
  RecipeTranslations,
  {
    readonly read: (
      request: TranslationRead
    ) => Effect.Effect<TranslatedRecipeView, TranslationRateLimited | TranslationFailed>
    /** Evicts the cached translations of one revision into one locale. False when the revision is not the Household's. */
    readonly evict: (
      scope: TranslationRead["scope"],
      recipeId: RecipeId,
      revisionId: RecipeRevisionId,
      locale: Locale
    ) => Effect.Effect<boolean>
  }
>()("@refood/api/RecipeTranslations") {
  static readonly layer = Layer.effect(
    RecipeTranslations,
    Effect.gen(function* () {
      const access = yield* TranslationCacheAccess
      const translator = yield* RecipeTranslator
      const limiter = yield* TranslationLimiter

      const read = Effect.fn("RecipeTranslations.read")(function* (request: TranslationRead) {
        const base = { recipeId: request.recipeId, revisionId: request.revisionId, locale: request.locale }
        if (request.locale === request.content.locale) {
          return {
            ...base,
            translatorVersion: Option.none(),
            fields: origins(new Set()),
            content: request.content
          }
        }
        const wanted = translatableFields.filter((field) => request.fields.includes(field))
        const cache = yield* access.forScope(request.scope)
        const key = { ...base, translatorVersion: translator.version }
        const cached = yield* cache.read(key, wanted)
        const missing = wanted.filter((field) => cached[field] === undefined && hasText(request.content, field))
        const fresh: RecipeText =
          missing.length === 0
            ? {}
            : yield* limiter.take(request.scope.memberId, request.clientId).pipe(
                Effect.andThen(
                  translator.translate({
                    revisionId: request.revisionId,
                    from: request.content.locale,
                    to: request.locale,
                    text: recipeText(request.content, missing)
                  })
                ),
                Effect.catchTag("TranslationUnavailable", () => Effect.fail(new TranslationFailed())),
                Effect.tap((text) => cache.write(key, text))
              )
        yield* Effect.logDebug("Recipe translation read").pipe(
          Effect.annotateLogs({
            revisionId: request.revisionId,
            locale: request.locale,
            cached: wanted.length - missing.length,
            translated: missing.length
          })
        )
        const text = { ...cached, ...fresh }
        // The translator and the cache both hold to the content's shape, so a mismatch here is a
        // broken invariant; it is still answered as a failed translation rather than a crash.
        const content = yield* Effect.fromOption(applyRecipeText(request.content, text), () => new TranslationFailed())
        return {
          ...base,
          translatorVersion: Option.some(translator.version),
          fields: origins(new Set(wanted)),
          content
        }
      })

      const evict = Effect.fn("RecipeTranslations.evict")(
        (scope: TranslationRead["scope"], recipeId: RecipeId, revisionId: RecipeRevisionId, locale: Locale) =>
          Effect.flatMap(access.forScope(scope), (cache) => cache.evict(recipeId, revisionId, locale))
      )

      return RecipeTranslations.of({ read, evict })
    })
  )
}
