import { cx } from "@refood/ui"
import { useI18n } from "../i18n/I18n.tsx"

const pages = ["privacy", "terms"] as const

/**
 * The privacy policy and terms of use, in the active language. apps/api renders both pages itself, so
 * these are plain links that leave the app.
 */
export const LegalLinks = ({ className }: { readonly className?: string }) => {
  const { t, locale } = useI18n()
  return (
    <div role="group" aria-label={t.legal.label} className={cx("flex flex-wrap justify-center gap-x-6", className)}>
      {pages.map((page) => (
        <a
          key={page}
          href={`/${page}?lang=${locale}`}
          className="inline-flex min-h-11 items-center text-center text-footnote text-text-muted underline"
        >
          {t.legal[page]}
        </a>
      ))}
    </div>
  )
}
