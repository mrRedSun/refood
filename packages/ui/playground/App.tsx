import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  BookOpen,
  CalendarDays,
  MessageCircle,
  Sheet,
  TabBar,
  ThemeStyles,
  Toast,
  User,
  useSpring,
  type IconGlyph,
  type ThemeName
} from "../src/index.ts"
import { dictionaries, type Locale } from "./i18n.ts"
import { AppearanceControls, type Notice, type ScreenProps } from "./shared.tsx"
import { ChatScreen } from "./screens/ChatScreen.tsx"
import { CookingView } from "./screens/CookingView.tsx"
import { PlanScreen } from "./screens/PlanScreen.tsx"
import { ProfileScreen } from "./screens/ProfileScreen.tsx"
import { RecipeSheet } from "./screens/RecipeSheet.tsx"
import { RecipesScreen } from "./screens/RecipesScreen.tsx"
import { readViewState, tabs, writeViewState, type Tab } from "./url.ts"

const tabIcons: Readonly<Record<Tab, IconGlyph>> = {
  chat: MessageCircle,
  recipes: BookOpen,
  plan: CalendarDays,
  profile: User
}

export const App = () => {
  const [view, setView] = useState(() => readViewState(window.location.search))
  const [notice, setNotice] = useState<(Notice & { readonly id: number }) | undefined>(undefined)
  const noticeCount = useRef(0)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [recipe, setRecipe] = useState<{ readonly id: string; readonly open: boolean } | undefined>(undefined)
  const [cookingId, setCookingId] = useState<string | undefined>(undefined)
  const { reduced, transition } = useSpring("gentle")
  const t = dictionaries[view.locale]

  useEffect(() => {
    document.documentElement.dataset["theme"] = view.theme
    document.documentElement.lang = view.locale
    window.history.replaceState(null, "", writeViewState(view))
  }, [view])

  const notify = useCallback((next: Notice) => {
    // Each notice gets its own id, so the same message twice in a row still restarts the toast.
    noticeCount.current += 1
    setNotice({ ...next, id: noticeCount.current })
  }, [])
  const dismiss = useCallback(() => {
    setNotice(undefined)
  }, [])
  const openRecipe = useCallback((id: string) => {
    setView((current) => ({ ...current, tab: "recipes" }))
    setRecipe({ id, open: true })
  }, [])

  const setTheme = (theme: ThemeName) => {
    setView((current) => ({ ...current, theme }))
  }
  const setLocale = (locale: Locale) => {
    setView((current) => ({ ...current, locale }))
  }

  const screen: ScreenProps = { t, locale: view.locale, notify, openRecipe }

  return (
    <MotionConfig reducedMotion="user">
      <ThemeStyles />
      <div className="mx-auto min-h-dvh max-w-lg bg-bg pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={view.tab}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={reduced ? transition : { ...transition, opacity: { duration: 0.12 } }}
          >
            {view.tab === "chat" ? (
              <ChatScreen
                {...screen}
                onOpenAppearance={() => {
                  setAppearanceOpen(true)
                }}
              />
            ) : view.tab === "recipes" ? (
              <RecipesScreen {...screen} />
            ) : view.tab === "plan" ? (
              <PlanScreen {...screen} />
            ) : (
              <ProfileScreen {...screen} theme={view.theme} onTheme={setTheme} onLocale={setLocale} />
            )}
          </motion.main>
        </AnimatePresence>
      </div>

      <TabBar
        className="fixed inset-x-0 bottom-0 z-30"
        label={t.tabBarLabel}
        active={view.tab}
        items={tabs.map((id) => ({ id, label: t.tabs[id], icon: tabIcons[id] }))}
        onSelect={(tab) => {
          setView((current) => ({ ...current, tab }))
        }}
      />

      <Toast
        className={
          view.tab === "chat"
            ? "bottom-[calc(8.5rem+env(safe-area-inset-bottom))]"
            : "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
        }
        open={notice !== undefined}
        id={notice?.id ?? 0}
        message={notice?.message ?? ""}
        {...(notice?.actionLabel === undefined ? {} : { actionLabel: notice.actionLabel })}
        {...(notice?.actionIcon === undefined ? {} : { actionIcon: notice.actionIcon })}
        {...(notice?.onAction === undefined ? {} : { onAction: notice.onAction })}
        onDismiss={dismiss}
      />

      <RecipeSheet
        t={t}
        locale={view.locale}
        recipeId={recipe?.id}
        open={recipe?.open ?? false}
        onClose={() => {
          setRecipe((current) => (current === undefined ? current : { ...current, open: false }))
        }}
        onStartCooking={(id) => {
          setRecipe((current) => (current === undefined ? current : { ...current, open: false }))
          setCookingId(id)
        }}
      />

      <CookingView
        t={t}
        locale={view.locale}
        recipeId={cookingId}
        onExit={() => {
          setCookingId(undefined)
        }}
      />

      <Sheet
        open={appearanceOpen}
        onClose={() => {
          setAppearanceOpen(false)
        }}
        title={t.appearance.title}
        closeLabel={t.close}
      >
        <AppearanceControls t={t} theme={view.theme} locale={view.locale} onTheme={setTheme} onLocale={setLocale} />
      </Sheet>
    </MotionConfig>
  )
}
