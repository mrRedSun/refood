import { themeNames, type ThemeName } from "../src/index.ts"
import { locales, type Locale } from "./i18n.ts"

export const tabs = ["chat", "recipes", "plan", "profile"] as const
export type Tab = (typeof tabs)[number]

export interface ViewState {
  readonly tab: Tab
  readonly theme: ThemeName
  readonly locale: Locale
}

const pick = <Value extends string>(values: readonly Value[], raw: string | null, fallback: Value): Value =>
  values.find((value) => value === raw) ?? fallback

/** Tab, theme and language live in the query string, so a link or a screenshot can name a view. */
export const readViewState = (search: string): ViewState => {
  const params = new URLSearchParams(search)
  return {
    tab: pick(tabs, params.get("tab"), "chat"),
    theme: pick(themeNames, params.get("theme"), "light"),
    locale: pick(locales, params.get("lang"), "uk")
  }
}

export const writeViewState = (state: ViewState): string =>
  `?${new URLSearchParams({ tab: state.tab, theme: state.theme, lang: state.locale }).toString()}`
