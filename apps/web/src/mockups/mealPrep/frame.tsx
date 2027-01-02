import { BookOpen, CalendarDays, cx, Icon, MessageCircle, Refrigerator, TabBar, User, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"
import { tabs, type Tab } from "../../app/tabs.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useShape, type Go } from "./view.ts"

const icons: Readonly<Record<Tab, IconGlyph>> = {
  chat: MessageCircle,
  recipes: BookOpen,
  plan: CalendarDays,
  pantry: Refrigerator,
  profile: User
}

/** The app around a screen, as `Shell` and `Sidebar` draw it, without their server data. */
export const Frame = ({
  active,
  go,
  dock = true,
  children
}: {
  readonly active: Tab
  readonly go: Go
  /** Off where the screen has a bar of its own at the bottom. */
  readonly dock?: boolean
  readonly children: ReactNode
}) => {
  const { t } = useI18n()
  const shape = useShape()
  const select = (tab: Tab) => {
    if (tab === "plan" || tab === "pantry") go.to(tab)
  }
  if (shape === "wide") {
    return (
      <div className="flex h-dvh overflow-hidden bg-bg">
        <div className="flex w-16 shrink-0 flex-col gap-3 px-2 py-4 xl:w-58 xl:px-3.5">
          <p className="px-2.5 text-center text-title text-text xl:text-left">
            <span className="xl:hidden">{t.appName.slice(0, 1)}</span>
            <span className="hidden xl:inline">{t.appName}</span>
          </p>
          <nav aria-label={t.tabBarLabel} className="flex flex-col gap-0.5">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-current={tab === active ? "page" : undefined}
                aria-label={t.tabs[tab]}
                onClick={() => {
                  select(tab)
                }}
                className={cx(
                  "flex h-11 cursor-pointer items-center justify-center gap-3 rounded-md text-body xl:justify-start xl:px-2.5",
                  tab === active
                    ? "bg-selected font-semibold text-on-selected shadow-floating"
                    : "font-medium text-text-muted"
                )}
              >
                <Icon icon={icons[tab]} size={20} />
                <span className="hidden xl:inline">{t.tabs[tab]}</span>
              </button>
            ))}
          </nav>
        </div>
        <main className="my-3 mr-3 flex min-w-0 flex-1 flex-col overflow-clip rounded-sheet bg-surface shadow-floating">
          {children}
        </main>
      </div>
    )
  }
  return (
    <>
      <main className={cx("flex min-h-dvh flex-col bg-bg", dock && "pb-24")}>{children}</main>
      {dock ? (
        <TabBar
          className="fixed inset-x-0 bottom-0 z-30"
          label={t.tabBarLabel}
          active={active}
          items={tabs.map((id) => ({ id, label: t.tabs[id], icon: icons[id] }))}
          onSelect={select}
        />
      ) : null}
    </>
  )
}
