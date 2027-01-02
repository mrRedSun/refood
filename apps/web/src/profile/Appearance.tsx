import { SegmentedControl, themes } from "@refood/ui"
import { languageNames, languageOrder, useI18n } from "../i18n/I18n.tsx"
import { usePreferences } from "../preferences/Preferences.tsx"
import { themeChoices } from "../preferences/preferences.ts"

/**
 * Theme, the theme's picture when it offers more than one, and language. Each applies at once and is
 * kept on this device; each theme keeps the picture picked for it.
 */
export const Appearance = () => {
  const { t, locale } = useI18n()
  const { theme, choice, background, setTheme, setBackground, setLocale } = usePreferences()
  const { backgrounds } = themes[theme]
  return (
    <section className="flex flex-col gap-5" aria-label={t.profile.appearance}>
      <div className="flex flex-col gap-2">
        <span className="px-1 text-footnote font-medium text-text-muted">{t.profile.theme}</span>
        <SegmentedControl
          label={t.profile.theme}
          value={choice}
          onChange={setTheme}
          wrap
          options={themeChoices.map((name) => ({ value: name, label: t.profile.themes[name] }))}
        />
      </div>
      {backgrounds.length > 1 && (
        <div className="flex flex-col gap-2">
          <span className="px-1 text-footnote font-medium text-text-muted">{t.profile.background}</span>
          <SegmentedControl
            label={t.profile.background}
            value={background}
            onChange={setBackground}
            wrap
            options={backgrounds.map(({ name }) => ({ value: name, label: t.profile.backgrounds[name] }))}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="px-1 text-footnote font-medium text-text-muted">{t.profile.language}</span>
        <SegmentedControl
          label={t.profile.language}
          value={locale}
          onChange={setLocale}
          options={languageOrder.map((value) => ({ value, label: languageNames[value] }))}
        />
      </div>
    </section>
  )
}
