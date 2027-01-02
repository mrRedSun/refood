import { Button, ChefHat, IconButton, MessageCircle, TopBar } from "@refood/ui"
import { useState } from "react"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { NotificationsOffer } from "../notifications/NotificationsOffer.tsx"
import { ChatDock } from "./ChatDock.tsx"
import { ChatImport, ChatInput, Transcript } from "./parts.tsx"
import { ThreadsSheet } from "./ThreadsSheet.tsx"
import type { ChatView } from "./useChatView.ts"

export const ChatPhone = ({ view }: { readonly view: ChatView }) => {
  const { t } = useI18n()
  const [listing, setListing] = useState(false)
  const { member, session } = view

  // The signed-in gate is above this screen.
  if (member === undefined) return null

  return (
    <div className="notice-motion flex min-h-[calc(100dvh-var(--nav-bottom))] flex-col">
      <TopBar
        large
        title={t.chat.title}
        trailing={
          <IconButton
            icon={MessageCircle}
            label={t.chat.threads}
            onClick={() => {
              session.threads.reload()
              setListing(true)
            }}
          />
        }
      />
      <div
        role="log"
        aria-label={t.chat.conversation}
        aria-live="off"
        data-holds-end=""
        tabIndex={-1}
        className="flex flex-1 flex-col gap-5 px-4 py-4"
      >
        <Transcript view={view} />
        <NotificationsOffer />
        {view.empty ? (
          <div className="flex flex-1 flex-col justify-end gap-2">
            <EmptyState icon={ChefHat} title={t.chat.emptyTitle} hint={t.chat.emptyHint} />
            {view.readOnly
              ? null
              : t.chat.starters.map((starter) => (
                  <Button
                    key={starter}
                    variant="secondary"
                    fullWidth
                    onClick={() => {
                      view.send(starter)
                    }}
                  >
                    {starter}
                  </Button>
                ))}
          </div>
        ) : null}
      </div>
      <ChatDock
        view={view}
        className="notice-motion sticky bottom-(--nav-bottom) z-10 w-full px-3 pt-1 pb-2"
        edge="right-4"
      >
        <ChatInput view={view} />
      </ChatDock>
      <ThreadsSheet
        open={listing}
        onClose={() => {
          setListing(false)
        }}
        me={member.id}
        active={session.threadId}
        onSelect={(id) => {
          setListing(false)
          view.select(id)
        }}
        onDelete={view.remove}
      />
      <ChatImport view={view} />
    </div>
  )
}
