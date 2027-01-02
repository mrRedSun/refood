import { Avatar, Icon, IconButton, SquarePen, useSpring, type IconGlyph } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { motion } from "motion/react"
import type { ReactNode } from "react"
import { useChatSession } from "../../features/chat/ChatSession.tsx"
import { threadTitle, useStartChat } from "../../features/chat/threads.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { usePictureSrc } from "../../profile/picture/Pictures.tsx"
import { useMember } from "../../session/Session.tsx"
import { tabPaths, tabs, type Tab } from "../tabs.ts"

/** How many chats the sidebar lists; the rest are on the Chat screen. */
const recentCount = 8

const Recents = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { threads, threadId } = useChatSession()
  if (threads.state._tag !== "Ready" || threads.state.value.length === 0) return null
  return (
    <ul className="flex flex-col gap-px">
      {threads.state.value.slice(0, recentCount).map((thread) => (
        <li key={thread.id}>
          <button
            type="button"
            aria-current={thread.id === threadId ? "true" : undefined}
            onClick={() => {
              void navigate({ to: "/chat", search: { thread: thread.id } })
            }}
            className="min-h-11 w-full cursor-pointer truncate rounded-md px-2.5 py-1.5 text-left text-callout text-text-muted transition-colors hover:bg-surface-muted hover:text-text active:bg-surface-pressed dense:min-h-0"
          >
            {threadTitle(t, thread)}
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * The desktop navigation: the five destinations, the latest chats and the Member. Between 1024 and
 * 1280 pixels it is a rail of icons. On the Chat screen the chats are listed there instead.
 */
export const Sidebar = ({
  active,
  icons,
  live
}: {
  readonly active: Tab
  readonly icons: Readonly<Record<Tab, IconGlyph>>
  /** What is being cooked, above the Member, while something is. */
  readonly live: ReactNode
}) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const member = useMember()
  const picture = usePictureSrc(member?.id)
  const { start, starting } = useStartChat()
  const { transition } = useSpring("snappy")
  return (
    <div data-sidebar="" className="z-10 flex w-16 shrink-0 flex-col gap-3 px-2 py-4 xl:w-58 xl:px-3.5">
      <p className="px-2.5 text-center text-title text-text xl:text-left">
        <span className="xl:hidden" aria-hidden="true">
          {t.appName.slice(0, 1)}
        </span>
        <span className="hidden xl:inline">{t.appName}</span>
      </p>
      <nav aria-label={t.tabBarLabel}>
        <ul className="flex flex-col gap-0.5">
          {tabs.map((tab) => (
            <li key={tab}>
              <button
                type="button"
                aria-current={tab === active ? "page" : undefined}
                aria-label={t.tabs[tab]}
                title={t.tabs[tab]}
                onClick={() => {
                  void navigate({ to: tabPaths[tab] })
                }}
                className="relative flex h-11 w-full cursor-pointer items-center justify-center gap-3 rounded-md text-body font-medium text-text-muted transition-colors hover:text-text aria-[current=page]:font-semibold aria-[current=page]:text-on-selected xl:justify-start xl:px-2.5"
              >
                {tab === active ? (
                  <motion.span
                    aria-hidden="true"
                    layoutId="sidebar-current"
                    transition={transition}
                    className="absolute inset-0 rounded-md bg-selected shadow-floating"
                  />
                ) : null}
                <span className="relative z-10 flex">
                  <Icon icon={icons[tab]} size={20} />
                </span>
                <span className="relative z-10 hidden xl:inline">{t.tabs[tab]}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-h-0 flex-1 flex-col gap-1 pt-3">
        {active === "chat" ? null : (
          <>
            <div className="flex items-center justify-center gap-2 xl:justify-between">
              <h2 className="hidden px-2.5 text-caption text-text-muted xl:block">{t.desktop.recentChats}</h2>
              <IconButton icon={SquarePen} label={t.chat.newChat} disabled={starting} onClick={start} />
            </div>
            <div className="hidden min-h-0 overflow-y-auto xl:block">
              <Recents />
            </div>
          </>
        )}
      </div>
      {live}
      {member === undefined ? null : (
        <button
          type="button"
          title={member.displayName}
          onClick={() => {
            void navigate({ to: "/profile" })
          }}
          className="flex cursor-pointer items-center justify-center gap-2.5 rounded-md p-1.5 transition-colors hover:bg-surface-muted active:bg-surface-pressed xl:justify-start"
        >
          <Avatar name={member.displayName} size="sm" {...picture} />
          <span className="hidden min-w-0 truncate text-callout text-text xl:inline">{member.displayName}</span>
        </button>
      )}
    </div>
  )
}
