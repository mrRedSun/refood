import { Button, CloudOff, RotateCcw } from "@refood/ui"
import { useRouterState } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { EmptyState } from "../components/EmptyState.tsx"
import { LegalLinks } from "../components/LegalLinks.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useSession } from "../session/Session.tsx"
import { returnToFor } from "../session/session.ts"

const FullScreen = ({ children }: { readonly children: ReactNode }) => (
  <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-bg px-6 pt-[env(safe-area-inset-top)] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
    {children}
  </div>
)

/**
 * The sign-in screen. Its button is a plain form, so it works before scripts load, and sends the
 * browser to the api's sign-in route with the page to come back to.
 */
export const SignInScreen = () => {
  const { t } = useI18n()
  const returnTo = useRouterState({ select: (state) => state.location.href })
  return (
    <FullScreen>
      <div className="flex flex-1 flex-col justify-center gap-3">
        <h1 className="text-display text-text">{t.appName}</h1>
        <p className="max-w-sm text-body text-text-muted">{t.signIn.tagline}</p>
      </div>
      <form method="get" action="/auth/sign-in">
        <input type="hidden" name="returnTo" value={returnToFor(returnTo)} />
        <Button type="submit" size="lg" fullWidth>
          {t.signIn.button}
        </Button>
      </form>
      <LegalLinks className="mt-2" />
    </FullScreen>
  )
}

/** Shows the app to a signed-in Member, and the sign-in screen, a wait or a retry to everyone else. */
export const Gate = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  const { view, retry } = useSession()
  switch (view._tag) {
    case "Checking":
      return (
        <FullScreen>
          <div className="flex flex-1 items-center justify-center" role="status">
            <span className="text-title text-text-muted">{t.appName}</span>
            <span className="sr-only">{t.signIn.checking}</span>
          </div>
        </FullScreen>
      )
    case "SignedOut":
      return <SignInScreen />
    case "Unreachable":
      return (
        <FullScreen>
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon={CloudOff}
              title={t.signIn.failedTitle}
              hint={t.signIn.failedHint}
              action={
                <Button variant="secondary" icon={RotateCcw} onClick={retry}>
                  {t.tryAgain}
                </Button>
              }
            />
          </div>
        </FullScreen>
      )
    case "SignedIn":
      return children
  }
}
