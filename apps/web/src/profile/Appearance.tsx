import { SegmentedControl } from "@refood/ui"
import { languageNames, languageOrder, useI18n } from "../i18n/I18n.tsx"
import { usePreferences } from "../preferences/Preferences.tsx"
import { themeChoices } from "../preferences/preferences.ts"

/** Theme and language. Both apply at once and are kept on this device. */
export const Appearance = () => {
  const { t, locale } = useI18n()
  const { choice, setTheme, setLocale } = usePreferences()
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
