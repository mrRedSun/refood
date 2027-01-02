import type { Locale } from "@refood/domain"
import type { ThemeName } from "@refood/ui"
import { Option } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react"
import {
  choiceOf,
  parseStoredPreferences,
  resolveTheme,
  serializePreferences,
  storageKey,
  themeColor,
  withTheme,
  type StoredPreferences,
  type ThemeChoice
} from "./preferences.ts"

/** Where preferences live: the browser's localStorage in the app, memory in tests. */
export interface PreferenceStore {
  readonly read: () => string | null
  readonly write: (value: string) => void
}

/** localStorage, tolerating browsers that refuse it (private modes, full quota): choices then last a visit. */
export const localPreferenceStore: PreferenceStore = {
  read: () => {
    try {
      return window.localStorage.getItem(storageKey)
    } catch {
      return null
    }
  },
  write: (value) => {
    try {
      window.localStorage.setItem(storageKey, value)
    } catch {
      // Nothing to do: the choice still applies until the page closes.
    }
  }
}

const darkQuery = "(prefers-color-scheme: dark)"

const subscribeToScheme = (onChange: () => void): (() => void) => {
  if (typeof window.matchMedia !== "function") return () => undefined
  const list = window.matchMedia(darkQuery)
  list.addEventListener("change", onChange)
  return () => {
    list.removeEventListener("change", onChange)
  }
}

const systemPrefersDark = (): boolean =>
  typeof window.matchMedia === "function" ? window.matchMedia(darkQuery).matches : false

/**
 * Puts a theme on the page: the `data-theme` packages/ui reads, and the browser chrome's colour. Every
 * theme-color tag gets it, whatever scheme its `media` names, so a chosen theme wins on either system.
 */
export const applyTheme = (theme: ThemeName): void => {
  document.documentElement.dataset["theme"] = theme
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = themeColor(theme)
  }
}

export interface Preferences {
  /** The theme on screen. */
  readonly theme: ThemeName
  /** What the Member picked, `auto` until they pick a theme. */
  readonly choice: ThemeChoice
  /** The language picked on this device, if any; see `resolveLocale`. */
  readonly chosenLocale: Option.Option<Locale>
  readonly setTheme: (choice: ThemeChoice) => void
  readonly setLocale: (locale: Locale) => void
}

const PreferencesContext = createContext<Preferences>({
  theme: "light",
  choice: "auto",
  chosenLocale: Option.none(),
  setTheme: () => undefined,
  setLocale: () => undefined
})

export interface PreferencesProviderProps {
  readonly store?: PreferenceStore
  readonly children: ReactNode
}

/** Theme and language choices, kept on this device and applied to the page as they change. */
export const PreferencesProvider = ({ store = localPreferenceStore, children }: PreferencesProviderProps) => {
  const [stored, setStored] = useState<StoredPreferences>(() => parseStoredPreferences(store.read()))
  const prefersDark = useSyncExternalStore(subscribeToScheme, systemPrefersDark, () => false)
  const theme = resolveTheme(stored.theme, prefersDark)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const update = useCallback(
    (next: StoredPreferences) => {
      setStored(next)
      store.write(serializePreferences(next))
    },
    [store]
  )

  const value = useMemo<Preferences>(
    () => ({
      theme,
      choice: choiceOf(stored),
      chosenLocale: Option.fromUndefinedOr(stored.locale),
      setTheme: (next) => {
        update(withTheme(stored, next))
      },
      setLocale: (next) => {
        update({ ...stored, locale: next })
      }
    }),
    [theme, stored, update]
  )

  return <PreferencesContext value={value}>{children}</PreferencesContext>
}

export const usePreferences = (): Preferences => use(PreferencesContext)
