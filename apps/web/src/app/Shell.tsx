import { BookOpen, CalendarDays, MessageCircle, TabBar, User, useSpring, type IconGlyph } from "@refood/ui"
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router"
import { motion } from "motion/react"
import { ChatSessionProvider } from "../features/chat/ChatSession.tsx"
import { SilpoReturnNotice } from "../features/silpo/SilpoReturnNotice.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { NoticesProvider } from "./Notices.tsx"
import { OfflineNotice } from "./OfflineNotice.tsx"
import { isImmersive, tabFromPath, tabPaths, tabs, type Tab } from "./tabs.ts"

const tabIcons: Readonly<Record<Tab, IconGlyph>> = {
  chat: MessageCircle,
  recipes: BookOpen,
  plan: CalendarDays,
  profile: User
}

/**
 * The signed-in app: the active tab above the bottom navigation. A tab enters on the gentle spring,
 * or with a short fade under reduced motion; the tab bar itself stays put.
 */
export const Shell = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const active = tabFromPath(pathname)
  const { reduced, transition } = useSpring("gentle")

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

  return (
    <NoticesProvider>
      <ChatSessionProvider>
        <div className="mx-auto min-h-dvh max-w-lg bg-bg pr-[env(safe-area-inset-right)] pb-(--nav-bottom) pl-[env(safe-area-inset-left)] lg:max-w-none lg:pl-56">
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
      <TabBar
        rail
        className="fixed inset-x-0 bottom-0 z-30 lg:inset-y-0 lg:right-auto lg:w-56"
        label={t.tabBarLabel}
        active={active}
        items={tabs.map((id) => ({ id, label: t.tabs[id], icon: tabIcons[id] }))}
        onSelect={(tab) => {
          void navigate({ to: tabPaths[tab] })
        }}
      />
    </NoticesProvider>
  )
}
