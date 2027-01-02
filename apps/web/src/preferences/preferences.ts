import { Locale } from "@refood/domain"
import { backgroundOf, themeNames, themes, type BackgroundName, type ThemeName } from "@refood/ui"
import { Option, Schema } from "effect"

/** Where this device keeps the Member's appearance choices. */
export const storageKey = "refood.preferences"

/** What is stored: each choice only once the Member has made it. */
export const StoredPreferences = Schema.Struct({
  theme: Schema.optionalKey(Schema.Literals(themeNames)),
  locale: Schema.optionalKey(Locale),
  /**
   * The picture picked for each theme, by theme name. Kept as plain text, so a name this version does
   * not know falls back to the theme's own picture and loses nothing else.
   */
  backgrounds: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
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
  ...(stored.backgrounds === undefined ? {} : { backgrounds: stored.backgrounds }),
  ...(choice === "auto" ? {} : { theme: choice })
})

/** The picture a theme is shown over on this device: the one picked for it, or the theme's own. */
export const backgroundIn = (stored: StoredPreferences, theme: ThemeName): BackgroundName =>
  backgroundOf(theme, stored.backgrounds?.[theme]).name

/** The preferences with a picture picked for a theme. The theme's own is kept as no choice. */
export const withBackground = (
  stored: StoredPreferences,
  theme: ThemeName,
  background: BackgroundName
): StoredPreferences => {
  const others = Object.entries(stored.backgrounds ?? {}).filter(([name]) => name !== theme)
  const backgrounds = Object.fromEntries(background === "original" ? others : [...others, [theme, background]])
  return {
    ...(stored.theme === undefined ? {} : { theme: stored.theme }),
    ...(stored.locale === undefined ? {} : { locale: stored.locale }),
    ...(Object.keys(backgrounds).length === 0 ? {} : { backgrounds })
  }
}

/** The Member's theme, or the system's light or dark until they pick one. */
export const resolveTheme = (chosen: ThemeName | undefined, systemPrefersDark: boolean): ThemeName =>
  chosen ?? (systemPrefersDark ? "dark" : "light")

/** The browser chrome colour for a theme: its page background, so the status bar blends in. */
export const themeColor = (theme: ThemeName): string => themes[theme].colors.bg
