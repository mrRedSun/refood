import {
  BookOpen,
  CalendarDays,
  cx,
  LiquidPanel,
  MessageCircle,
  Refrigerator,
  TabBar,
  User,
  type IconGlyph
} from "@refood/ui"
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"
import { ChatSessionProvider } from "../features/chat/ChatSession.tsx"
import { KitchenProvider } from "../features/cooking/Kitchen.tsx"
import { EndedBar, SidebarPill } from "../features/cooking/live/DesktopLive.tsx"
import { PhonePill } from "../features/cooking/live/PhonePill.tsx"
import { useLiveCooking } from "../features/cooking/live/useLiveCooking.ts"
import { FoodsProvider } from "../features/foods/Foods.tsx"
import { InstallCard } from "../features/install/InstallCard.tsx"
import { NotificationsProvider } from "../features/notifications/NotificationsContext.tsx"
import { PrepProvider } from "../features/mealPrep/PrepProvider.tsx"
import { PantryReports } from "../features/pantry/PantryReports.tsx"
import { ShoppingReports } from "../features/plan/ShoppingReports.tsx"
import { SilpoReturnNotice } from "../features/silpo/SilpoReturnNotice.tsx"
import { UpdateBar, UpdateCard } from "../features/whatsNew/UpdateNotice.tsx"
import { WhatsNewProvider } from "../features/whatsNew/WhatsNewContext.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useMember } from "../session/Session.tsx"
import { Sidebar } from "./desktop/Sidebar.tsx"
import { useLayout } from "./layout.tsx"
import { NoticesProvider } from "./Notices.tsx"
import { OfflineNotice } from "./OfflineNotice.tsx"
import { preloadScreens } from "./router.tsx"
import { hasOwnDock, isImmersive, tabFromPath, tabPaths, tabs, type Tab } from "./tabs.ts"
import { KeptProvider } from "./transitions/kept.tsx"

const tabIcons: Readonly<Record<Tab, IconGlyph>> = {
  chat: MessageCircle,
  recipes: BookOpen,
  plan: CalendarDays,
  pantry: Refrigerator,
  profile: User
}

// Each place reads the source itself, which is below the KitchenProvider that `Signed` draws.
const LiveInSidebar = () => <SidebarPill live={useLiveCooking()} />
const LiveBar = () => <EndedBar live={useLiveCooking()} />
const LiveOnPhone = ({ above }: { readonly above: "tabs" | "edge" }) => (
  <PhonePill live={useLiveCooking()} above={above} />
)

/** What every composition of the signed-in app shares. */
const Signed = ({ children }: { readonly children: ReactNode }) => {
  const member = useMember()
  // The signed-in gate is above this.
  if (member === undefined) return null
  return (
    <NoticesProvider>
      <PantryReports />
      <ShoppingReports />
      <KeptProvider>
        <KitchenProvider key={member.id} member={member.id}>
          <PrepProvider member={member.id}>
            <ChatSessionProvider member={member.id}>
              <NotificationsProvider member={member.id}>
                <WhatsNewProvider>
                  <FoodsProvider>{children}</FoodsProvider>
                </WhatsNewProvider>
              </NotificationsProvider>
            </ChatSessionProvider>
          </PrepProvider>
        </KitchenProvider>
      </KeptProvider>
    </NoticesProvider>
  )
}

/**
 * The signed-in app: on a phone the active tab above the bottom navigation, on a desktop beside the
 * sidebar. How one screen gives way to another is drawn by `transitions/transitions.css`.
 */
export const Shell = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  // The screen that is drawn, not the one asked for: a transition pictures the old one first.
  const pathname = useRouterState({ select: (state) => state.matches.at(-1)?.pathname ?? state.location.pathname })
  const active = tabFromPath(pathname)
  const desktop = useLayout() === "desktop"
  useEffect(preloadScreens, [])

  // Guided Cooking Mode takes the whole screen, without the tab bar.
  if (isImmersive(pathname)) {
    return (
      <Signed>
        <OfflineNotice />
        <Outlet />
      </Signed>
    )
  }

  if (desktop) {
    // The window itself never scrolls: each screen scrolls its own columns under its toolbar.
    return (
      <Signed>
        <div className="canvas flex h-dvh overflow-hidden">
          <Sidebar active={active} icons={tabIcons} live={<LiveInSidebar />} />
          {/* The screen is a sheet of its own beside the navigation, which stays on the canvas. */}
          <LiquidPanel
            as="div"
            refraction={36}
            className="notice-motion mt-3 mr-3 mb-[calc(0.75rem+var(--notice-room,0px))] flex min-w-0 flex-1 flex-col rounded-sheet shadow-floating"
            innerClassName="flex min-h-0 flex-1 flex-col overflow-clip rounded-sheet"
          >
            <OfflineNotice />
            <LiveBar />
            <UpdateBar />
            <SilpoReturnNotice />
            <main key={active} data-screen="" className="min-h-0 flex-1">
              <Outlet />
            </main>
          </LiquidPanel>
        </div>
      </Signed>
    )
  }

  const page = hasOwnDock(pathname)
  return (
    <Signed>
      <div
        // The plan lays its week out in as many columns as fit; the other screens are one column.
        className={cx(
          "canvas notice-motion mx-auto min-h-dvh pr-[env(safe-area-inset-right)] pb-[calc(var(--pill-room,0px)+var(--notice-room,0px))] pl-[env(safe-area-inset-left)] data-[tabs]:pb-(--nav-bottom)",
          active !== "plan" && "max-w-lg"
        )}
        data-tabs={page ? undefined : ""}
      >
        <main key={active}>
          <OfflineNotice />
          <SilpoReturnNotice />
          <Outlet />
        </main>
      </div>
      <LiveOnPhone above={page ? "edge" : "tabs"} />
      {page ? null : <UpdateCard />}
      {/* Profile has its own row for it, and one offer on a screen is enough. */}
      {page || active === "profile" ? null : <InstallCard />}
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
    </Signed>
  )
}
