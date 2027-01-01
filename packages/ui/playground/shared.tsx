import { SegmentedControl, themeNames, type IconGlyph, type ThemeName } from "../src/index.ts"
import type { Dictionary, Locale } from "./i18n.ts"

export interface Notice {
  readonly message: string
  readonly actionLabel?: string
  readonly actionIcon?: IconGlyph
  readonly onAction?: () => void
}

/** Shared by every screen of the prototype. */
export interface ScreenProps {
  readonly t: Dictionary
  readonly locale: Locale
  readonly notify: (notice: Notice) => void
  readonly openRecipe: (id: string) => void
}

export interface AppearanceControlsProps {
  readonly t: Dictionary
  readonly theme: ThemeName
  readonly locale: Locale
  readonly onTheme: (theme: ThemeName) => void
  readonly onLocale: (locale: Locale) => void
}

/** Theme and language, as Profile and the prototype's own sheet show them. */
export const AppearanceControls = ({ t, theme, locale, onTheme, onLocale }: AppearanceControlsProps) => (
  <div className="flex flex-col gap-5 py-2">
    <div className="flex flex-col gap-2">
      <span className="px-1 text-footnote font-medium text-text-muted">{t.appearance.theme}</span>
      <SegmentedControl
        label={t.appearance.theme}
        value={theme}
        onChange={onTheme}
        wrap
        options={themeNames.map((name) => ({ value: name, label: t.appearance.themes[name] }))}
      />
    </div>
    <div className="flex flex-col gap-2">
      <span className="px-1 text-footnote font-medium text-text-muted">{t.appearance.language}</span>
      <SegmentedControl
        label={t.appearance.language}
        value={locale}
        onChange={onLocale}
        options={[
          { value: "uk", label: "Українська" },
          { value: "en", label: "English" }
        ]}
      />
    </div>
  </div>
)
