import type { TranslationCache } from "@refood/db"
import {
  type RecipeText,
  RecipeTranslator,
  type TranslationRequest,
  TranslationUnavailable,
  textFields
} from "@refood/domain"
import { Effect, Layer } from "effect"
import { RecipeTranslations, TranslationCacheAccess } from "../../src/RecipeTranslations.ts"
import { TranslationLimiter, type TranslationLimits } from "../../src/TranslationLimiter.ts"
import type { FakeRecipeState } from "./FakeRecipes.ts"

/** A translator in memory: it prefixes each text with the target locale, and can be told to fail. */
export interface FakeTranslator {
  version: string
  failing: boolean
  /** Never answers. */
  hanging?: boolean
  /** What it answers for a title in English, in place of the marked one. */
  english?: string
  readonly calls: TranslationRequest[]
}

export const fakeTranslator = (): FakeTranslator => ({ version: "1/test-model", failing: false, calls: [] })

const prefixed = (request: TranslationRequest): RecipeText => {
  const mark = (text: string) => `[${request.to}] ${text}`
  return {
    ...(request.text.title === undefined ? {} : { title: mark(request.text.title) }),
    ...(request.text.details === undefined ? {} : { details: request.text.details }),
    ...(request.text.ingredients === undefined
      ? {}
      : { ingredients: request.text.ingredients.map((line) => ({ ...line, name: mark(line.name) })) }),
    ...(request.text.steps === undefined
      ? {}
      : { steps: request.text.steps.map((line) => ({ ...line, text: mark(line.text) })) })
  }
}

/**
 * The translation cache in memory, with the Postgres rules that matter here: entries are keyed by
 * revision, locale, version and field, and only revisions of the caller's live Recipes count.
 */
const fakeCacheAccess = (recipes: FakeRecipeState, entries: Map<string, unknown>) =>
  Layer.succeed(
    TranslationCacheAccess,
    TranslationCacheAccess.of({
      forScope: (scope) =>
        Effect.sync((): TranslationCache["Service"] => {
          const owns = (recipeId: string, revisionId: string) => {
            const row = [...recipes].find(([id]) => id === recipeId)?.[1]
            return (
              row?.householdId === scope.householdId &&
              !row.deleted &&
              row.revisions.some((revision) => revision.id === revisionId)
            )
          }
          const entryKey = (key: { revisionId: string; locale: string; translatorVersion: string }, field: string) =>
            `${key.revisionId}|${key.locale}|${key.translatorVersion}|${field}`
          return {
            read: (key, fields) =>
              Effect.sync(() =>
                owns(key.recipeId, key.revisionId)
                  ? Object.fromEntries(
                      fields.flatMap((field) => {
                        const text = entries.get(entryKey(key, field))
                        return text === undefined ? [] : [[field, text]]
                      })
                    )
                  : {}
              ),
            write: (key, text) =>
              Effect.sync(() => {
                if (!owns(key.recipeId, key.revisionId)) return
                for (const field of textFields(text)) {
                  const name = entryKey(key, field)
                  if (!entries.has(name)) entries.set(name, text[field])
                }
              }),
            evict: (recipeId, revisionId, locale) =>
              Effect.sync(() => {
                if (!owns(recipeId, revisionId)) return false
                for (const name of [...entries.keys()]) {
                  if (name.startsWith(`${revisionId}|${locale}|`)) entries.delete(name)
                }
                return true
              })
          }
        })
    })
  )

/** `RecipeTranslations` over the fake cache and translator, with the limits given. */
export const fakeTranslations = (
  recipes: FakeRecipeState,
  translator: FakeTranslator,
  limits: TranslationLimits,
  entries: Map<string, unknown> = new Map()
) =>
  RecipeTranslations.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        fakeCacheAccess(recipes, entries),
        Layer.effect(TranslationLimiter, TranslationLimiter.make(limits)),
        Layer.succeed(
          RecipeTranslator,
          RecipeTranslator.of({
            get version() {
              return translator.version
            },
            translate: (request) =>
              Effect.suspend(() => {
                translator.calls.push(request)
                if (translator.hanging === true) return Effect.never
                if (translator.english !== undefined && request.to === "en") {
                  return Effect.succeed({ title: translator.english })
                }
                return translator.failing
                  ? Effect.fail(new TranslationUnavailable({ cause: "scripted failure" }))
                  : Effect.succeed(prefixed(request))
              })
          })
        )
      )
    )
  )
