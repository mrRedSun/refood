import { BookOpen, CalendarDays, Icon, Logo, MessageCircle, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"
import { LegalLinks } from "../../components/LegalLinks.tsx"
import { useI18n } from "../../i18n/I18n.tsx"

const features = [
  ["chat", MessageCircle],
  ["recipes", BookOpen],
  ["plan", CalendarDays]
] as const satisfies readonly (readonly [string, IconGlyph])[]

/**
 * Who has not signed in, on a desktop: the app and what to do next on one side, what it does on the
 * other. `children` is the sign-in button, or what stands in for it.
 */
export const SignInDesktop = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  return (
    <div className="canvas grid min-h-dvh grid-cols-2">
      <div className="flex flex-col px-12 py-10 xl:px-20">
        <div className="my-auto flex max-w-md flex-col items-start gap-6">
          <h1 className="flex items-center gap-4 text-display text-text">
            <Logo className="size-14" />
            {t.appName}
          </h1>
          <p className="text-title font-normal text-text-muted">{t.signIn.tagline}</p>
          {children}
        </div>
        <LegalLinks className="justify-start" />
      </div>
      <ul className="flex flex-col justify-center gap-4 border-l border-border bg-surface-muted px-12 py-10 xl:px-20">
        {features.map(([name, icon]) => (
          <li key={name} className="flex max-w-xl gap-4 rounded-xl border border-border bg-surface p-5 shadow-card">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-on-accent-soft">
              <Icon icon={icon} size={20} />
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-headline text-text">{t.signIn.features[name].title}</span>
              <span className="text-body text-text-muted">{t.signIn.features[name].hint}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
