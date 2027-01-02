import { Button, CloudOff, Logo, RotateCcw } from "@refood/ui"
import { useRouterState } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { EmptyState } from "../components/EmptyState.tsx"
import { LegalLinks } from "../components/LegalLinks.tsx"
import { PicturesProvider } from "../profile/picture/Pictures.tsx"
import { PantryProvider } from "../features/pantry/PantryStore.tsx"
import { ShoppingListProvider } from "../features/plan/ShoppingListStore.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useSession } from "../session/Session.tsx"
import { returnToFor } from "../session/session.ts"
import { SignInDesktop } from "./desktop/SignInDesktop.tsx"
import { useLayout } from "./layout.tsx"

const FullScreen = ({ children }: { readonly children: ReactNode }) => (
  <div className="canvas mx-auto flex min-h-dvh max-w-lg flex-col px-6 pt-[env(safe-area-inset-top)] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
    {children}
  </div>
)

/**
 * The sign-in screen. Its button is a plain form, so it works before scripts load, and sends the
 * browser to the api's sign-in route with the page to come back to.
 */
export const SignInScreen = () => {
  const { t } = useI18n()
  const desktop = useLayout() === "desktop"
  const returnTo = useRouterState({ select: (state) => state.location.href })
  const form = (
    <form method="get" action="/auth/sign-in">
      <input type="hidden" name="returnTo" value={returnToFor(returnTo)} />
      <Button type="submit" size="lg" fullWidth={!desktop}>
        {t.signIn.button}
      </Button>
    </form>
  )
  if (desktop) return <SignInDesktop>{form}</SignInDesktop>
  return (
    <FullScreen>
      <div className="flex flex-1 flex-col justify-center gap-3">
        <h1 className="flex items-center gap-3 text-display text-text">
          <Logo className="size-12" />
          {t.appName}
        </h1>
        <p className="max-w-sm text-body text-text-muted">{t.signIn.tagline}</p>
      </div>
      {form}
      <LegalLinks className="mt-2" />
    </FullScreen>
  )
}

/** Shows the app to a signed-in Member, and the sign-in screen, a wait or a retry to everyone else. */
export const Gate = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  const { view, retry } = useSession()
  const desktop = useLayout() === "desktop"
  switch (view._tag) {
    case "Checking": {
      const wait = (
        <div className="flex flex-1 items-center justify-center" role="status">
          <span className="flex items-center gap-2.5 text-title text-text-muted">
            <Logo className="size-9" />
            {t.appName}
          </span>
          <span className="sr-only">{t.signIn.checking}</span>
        </div>
      )
      return desktop ? <div className="canvas flex min-h-dvh">{wait}</div> : <FullScreen>{wait}</FullScreen>
    }
    case "SignedOut":
      return <SignInScreen />
    case "Unreachable": {
      const failed = (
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
      )
      return desktop ? <div className="canvas flex min-h-dvh">{failed}</div> : <FullScreen>{failed}</FullScreen>
    }
    case "SignedIn":
      // Inside the signed-in branch, so the next Member starts with no list, no Pantry and no pictures.
      return (
        <ShoppingListProvider>
          <PantryProvider>
            <PicturesProvider>{children}</PicturesProvider>
          </PantryProvider>
        </ShoppingListProvider>
      )
  }
}
