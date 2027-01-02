import { RouterProvider } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, type ReactNode } from "react"
import { MotionConfig } from "motion/react"
import { RunProvider, type Run } from "../api/Run.tsx"
import { InstallProvider } from "../features/install/InstallContext.tsx"
import { noInstall, type InstallStore } from "../features/install/store.ts"
import { noPushDevice, type PushDevice } from "../features/notifications/device.ts"
import { PushDeviceProvider } from "../features/notifications/NotificationsContext.tsx"
import { BuildProvider, noBuild, type RunningBuild } from "../features/whatsNew/BuildContext.tsx"
import { RecipeTimersProvider } from "../features/recipes/parts/timers.tsx"
import { TimerReportsProvider } from "../features/timerReports/TimerReports.tsx"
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

export interface AppProps {
  readonly run: Run
  readonly router: AppRouter
  readonly store?: PreferenceStore
  /** The browser's offer to install, caught before the app renders. */
  readonly install?: InstallStore
  /** The build this page runs, read before the app renders. */
  readonly build?: RunningBuild
  /** The browser's notifications. */
  readonly push?: PushDevice
}

/** Everything below `src/main.tsx`: the runtime, preferences, session, language and routes. */
export const App = ({ run, router, store, install = noInstall, build = noBuild, push = noPushDevice }: AppProps) => (
  <MotionConfig reducedMotion="user">
    <RunProvider run={run}>
      <PreferencesProvider {...(store === undefined ? {} : { store })}>
        <SessionProvider>
          <Localized>
            <LayoutProvider>
              <TimerReportsProvider>
                <RecipeTimersProvider>
                  <InstallProvider value={install}>
                    <BuildProvider value={build}>
                      <PushDeviceProvider value={push}>
                        <RouterProvider router={router} />
                      </PushDeviceProvider>
                    </BuildProvider>
                  </InstallProvider>
                </RecipeTimersProvider>
              </TimerReportsProvider>
            </LayoutProvider>
          </Localized>
        </SessionProvider>
      </PreferencesProvider>
    </RunProvider>
  </MotionConfig>
)
