import type { Locale, RecipeContent } from "@refood/domain"
import { useEffect, useReducer } from "react"
import { useCall } from "../../api/useCall.ts"
import { recipeCalls, type RecipeRecord } from "./api/RecipeApi.ts"

export type TranslationView =
  | { readonly _tag: "Original" }
  | { readonly _tag: "Translating" }
  | { readonly _tag: "Translated"; readonly content: RecipeContent }
  | TranslationProblem

export type TranslationProblem =
  { readonly _tag: "Failed" } | { readonly _tag: "Limited"; readonly retryAfterSeconds: number }

type Entry = { readonly _tag: "Translated"; readonly content: RecipeContent } | TranslationProblem

/**
 * The Recipe's text in `language`. Each revision and language is asked for once while the screen is
 * open, so switching back and forth is instant; a failed one is asked for again next time.
 */
export const useTranslation = (recipe: RecipeRecord, language: Locale): TranslationView => {
  const call = useCall()
  const [cache, store] = useReducer(
    (current: ReadonlyMap<string, Entry>, [key, entry]: readonly [string, Entry | undefined]) => {
      const next = new Map(current)
      if (entry === undefined) next.delete(key)
      else next.set(key, entry)
      return next
    },
    new Map<string, Entry>()
  )
  const needed = language !== recipe.content.locale
  const key = `${recipe.revisionId}:${language}`
  const cached = cache.get(key)
  const missing = needed && cached === undefined
  const { id, revisionId } = recipe

  useEffect(() => {
    if (!missing) return
    const controller = new AbortController()
    void call(recipeCalls.translate(id, revisionId, language), controller).then((outcome) => {
      if (outcome._tag === "Ok") store([key, { _tag: "Translated", content: outcome.value }])
      else if (outcome._tag === "Err") {
        store([
          key,
          outcome.error._tag === "TranslationLimited"
            ? { _tag: "Limited", retryAfterSeconds: outcome.error.retryAfterSeconds }
            : { _tag: "Failed" }
        ])
      }
    })
    return () => {
      controller.abort()
    }
  }, [missing, call, id, revisionId, language, key])

  // Leaving a failed language forgets the failure, so choosing it again retries.
  useEffect(() => {
    if (cached === undefined || cached._tag === "Translated") return
    return () => {
      store([key, undefined])
    }
  }, [cached, key])

  if (!needed) return { _tag: "Original" }
  return cached ?? { _tag: "Translating" }
}
