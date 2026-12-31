import { BookOpen, CalendarDays, MessageCircle, TabBar, User, useSpring, type IconGlyph } from "@refood/ui"
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router"
import { motion } from "motion/react"
import { ChatSessionProvider } from "../features/chat/ChatSession.tsx"
import { SilpoReturnNotice } from "../features/silpo/SilpoReturnNotice.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { Sidebar } from "./desktop/Sidebar.tsx"
import { useLayout } from "./layout.tsx"
import { NoticesProvider } from "./Notices.tsx"
import { OfflineNotice } from "./OfflineNotice.tsx"
import { hasOwnDock, isImmersive, tabFromPath, tabPaths, tabs, type Tab } from "./tabs.ts"

const tabIcons: Readonly<Record<Tab, IconGlyph>> = {
  chat: MessageCircle,
  recipes: BookOpen,
  plan: CalendarDays,
  profile: User
}

/**
 * The signed-in app: on a phone the active tab above the bottom navigation, on a desktop beside the
 * sidebar. On a phone a tab enters on the gentle spring, or with a short fade under reduced motion; on
 * a desktop it only fades, so a big window does not move.
 */
export const Shell = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const active = tabFromPath(pathname)
  const { reduced, transition } = useSpring("gentle")
  const desktop = useLayout() === "desktop"

  // Guided Cooking Mode takes the whole screen, without the tab bar.
  if (isImmersive(pathname)) {
    return (
      <NoticesProvider>
        <ChatSessionProvider>
          <OfflineNotice />
          <Outlet />
        </ChatSessionProvider>
      </NoticesProvider>
    )
  }

  if (desktop) {
    // The window itself never scrolls: each screen scrolls its own columns under its toolbar.
    return (
      <NoticesProvider>
        <ChatSessionProvider>
          <div className="flex h-dvh overflow-hidden bg-bg">
            <Sidebar active={active} icons={tabIcons} />
            {/* The screen is a sheet of its own beside the navigation, which stays on the canvas. */}
            <div className="my-3 mr-3 flex min-w-0 flex-1 flex-col overflow-clip rounded-sheet bg-surface shadow-floating">
              <OfflineNotice />
              <SilpoReturnNotice />
              <motion.main
                key={active}
                className="min-h-0 flex-1"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.12 }}
              >
                <Outlet />
              </motion.main>
            </div>
          </div>
        </ChatSessionProvider>
      </NoticesProvider>
    )
  }

  const page = hasOwnDock(pathname)
  return (
    <NoticesProvider>
      <ChatSessionProvider>
        <div
          className="mx-auto min-h-dvh max-w-lg bg-bg pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] data-[tabs]:pb-(--nav-bottom)"
          data-tabs={page ? undefined : ""}
        >
          <motion.main
            key={active}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            transition={reduced ? transition : { ...transition, opacity: { duration: 0.12 } }}
          >
            <OfflineNotice />
            <SilpoReturnNotice />
            <Outlet />
          </motion.main>
        </div>
      </ChatSessionProvider>
      {page ? null : (
        <TabBar
          className="fixed inset-x-0 bottom-0 z-30"
          label={t.tabBarLabel}
          active={active}
          items={tabs.map((id) => ({ id, label: t.tabs[id], icon: tabIcons[id] }))}
          onSelect={(tab) => {
            void navigate({ to: tabPaths[tab] })
          }}
        />
      )}
    </NoticesProvider>
  )
}
