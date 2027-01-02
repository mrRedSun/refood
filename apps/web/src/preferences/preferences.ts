import { Locale } from "@refood/domain"
import { themeNames, themes, type ThemeName } from "@refood/ui"
import { Option, Schema } from "effect"

/** Where this device keeps the Member's appearance choices. */
export const storageKey = "refood.preferences"

/** What is stored: each choice only once the Member has made it. */
export const StoredPreferences = Schema.Struct({
  theme: Schema.optionalKey(Schema.Literals(themeNames)),
  locale: Schema.optionalKey(Locale)
})
export type StoredPreferences = typeof StoredPreferences.Type

const StoredPreferencesJson = Schema.fromJsonString(StoredPreferences)
const decodeStored = Schema.decodeUnknownOption(StoredPreferencesJson)
const encodeStored = Schema.encodeSync(StoredPreferencesJson)

/** Reads what storage holds; anything missing, unreadable or from an older shape counts as no choice. */
export const parseStoredPreferences = (raw: string | null): StoredPreferences =>
  raw === null ? {} : Option.getOrElse(decodeStored(raw), () => ({}))

export const serializePreferences = (preferences: StoredPreferences): string => encodeStored(preferences)

/** A theme, or `auto`: Light or Dark as the system is, which is also what no choice means. */
export type ThemeChoice = ThemeName | "auto"

export const themeChoices: readonly ThemeChoice[] = ["auto", ...themeNames]

/** What the Member chose, as the picker shows it. */
export const choiceOf = (stored: StoredPreferences): ThemeChoice => stored.theme ?? "auto"

/** The preferences with a new theme choice: `auto` is kept as no choice, so the theme follows the system. */
export const withTheme = (stored: StoredPreferences, choice: ThemeChoice): StoredPreferences => ({
  ...(stored.locale === undefined ? {} : { locale: stored.locale }),
  ...(choice === "auto" ? {} : { theme: choice })
})

/** The Member's theme, or the system's light or dark until they pick one. */
export const resolveTheme = (chosen: ThemeName | undefined, systemPrefersDark: boolean): ThemeName =>
  chosen ?? (systemPrefersDark ? "dark" : "light")

/** The browser chrome colour for a theme: its page background, so the status bar blends in. */
export const themeColor = (theme: ThemeName): string => themes[theme].colors.bg
