import { RouterProvider } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, type ReactNode } from "react"
import { MotionConfig } from "motion/react"
import { RunProvider, type Run } from "../api/Run.tsx"
import { ShoppingListProvider } from "../features/plan/ShoppingListStore.tsx"
import { RecipeTimersProvider } from "../features/recipes/parts/timers.tsx"
import { I18nProvider } from "../i18n/I18n.tsx"
import { browserLocale, resolveLocale } from "../i18n/locale.ts"
import { LayoutProvider } from "./layout.tsx"
import { PreferencesProvider, usePreferences, type PreferenceStore } from "../preferences/Preferences.tsx"
import { SessionProvider, useSession } from "../session/Session.tsx"
import type { AppRouter } from "./router.tsx"

/** The language: picked on this device, else the Member's own, else the browser's. */
const Localized = ({ children }: { readonly children: ReactNode }) => {
  const { chosenLocale } = usePreferences()
  const { view } = useSession()
  const locale = resolveLocale({
    chosen: chosenLocale,
    member: view._tag === "SignedIn" ? Option.some(view.member.locale) : Option.none(),
    browser: browserLocale(navigator.languages)
  })
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  return <I18nProvider locale={locale}>{children}</I18nProvider>
}

/** The shared ShoppingList, started afresh for whoever signs in. */
const OwnShoppingList = ({ children }: { readonly children: ReactNode }) => {
  const { view } = useSession()
  return (
    <ShoppingListProvider key={view._tag === "SignedIn" ? view.member.id : view._tag}>{children}</ShoppingListProvider>
  )
}

export interface AppProps {
  readonly run: Run
  readonly router: AppRouter
  readonly store?: PreferenceStore
}

/** Everything below `src/main.tsx`: the runtime, preferences, session, language and routes. */
export const App = ({ run, router, store }: AppProps) => (
  <MotionConfig reducedMotion="user">
    <RunProvider run={run}>
      <PreferencesProvider {...(store === undefined ? {} : { store })}>
        <SessionProvider>
          <Localized>
            <LayoutProvider>
              <RecipeTimersProvider>
                <OwnShoppingList>
                  <RouterProvider router={router} />
                </OwnShoppingList>
              </RecipeTimersProvider>
            </LayoutProvider>
          </Localized>
        </SessionProvider>
      </PreferencesProvider>
    </RunProvider>
  </MotionConfig>
)
