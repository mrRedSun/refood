import type { Locale } from "@refood/domain"
import { createContext, use, type ReactNode } from "react"
import type { Dictionary } from "./dictionary.ts"
import { en } from "./en.ts"
import { uk } from "./uk.ts"

export const dictionaries: Readonly<Record<Locale, Dictionary>> = { en, uk }

/** Each language named in itself, so a reader finds theirs whichever language is showing. */
export const languageNames: Readonly<Record<Locale, string>> = { uk: "Українська", en: "English" }

/** The order the language switch offers them in. */
export const languageOrder: readonly Locale[] = ["uk", "en"]

export interface I18n {
  readonly locale: Locale
  readonly t: Dictionary
}

const I18nContext = createContext<I18n>({ locale: "en", t: en })

export const I18nProvider = ({ locale, children }: { readonly locale: Locale; readonly children: ReactNode }) => (
  <I18nContext value={{ locale, t: dictionaries[locale] }}>{children}</I18nContext>
)

/** The active locale and its dictionary. */
export const useI18n = (): I18n => use(I18nContext)
