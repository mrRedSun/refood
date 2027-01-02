import {
  Button,
  ChefHat,
  cx,
  Icon,
  IconButton,
  Plus,
  RotateCcw,
  Search,
  Skeleton,
  SquarePen,
  TextField,
  Toggle,
  Image,
  Info,
  Link,
  touchFirstQuery,
  Trash2
} from "@refood/ui"
import type { ChatThreadId } from "@refood/domain"
import { Option } from "effect"
import { useState } from "react"
import { useMediaQuery, useRoomy } from "../../app/layout.tsx"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { recipeBesideTalk } from "./context.ts"
import { NotificationsOffer } from "../notifications/NotificationsOffer.tsx"
import { ChatDock } from "./ChatDock.tsx"
import { ContextPanel } from "./ContextPanel.tsx"
import { DeleteChat } from "./DeleteChat.tsx"
import { ChatImport, ChatInput, Transcript } from "./parts.tsx"
import { threadTitle, useStartChat } from "./threads.ts"
import { useShareThread } from "./ThreadsSheet.tsx"
import type { ChatView } from "./useChatView.ts"
import { useAddPhotos } from "./useAddPhotos.ts"
import { useWeekBeside } from "./useWeekBeside.ts"

const ThreadColumn = ({ view }: { readonly view: ChatView }) => {
  const { t, locale } = useI18n()
  const { threads, threadId } = view.session
  const { start, starting } = useStartChat()
  const [query, setQuery] = useState("")
  const needle = query.trim().toLocaleLowerCase(locale)

  const list = () => {
    switch (threads.state._tag) {
      case "Loading":
        return (
          <div role="status" aria-label={t.loading} className="flex flex-col gap-2 px-2">
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        )
      case "Failed":
        return (
          <div role="alert" className="flex flex-col items-start gap-2 px-3">
            <p className="text-footnote text-danger">{t.chat.threadsFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={threads.reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready": {
        const shown = threads.state.value.filter((thread) =>
          threadTitle(t, thread).toLocaleLowerCase(locale).includes(needle)
        )
        return shown.length === 0 ? (
          <p className="px-3 text-footnote text-text-muted">{t.chat.threadsEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-px px-2">
            {shown.map((thread) => {
              const title = threadTitle(t, thread)
              const current = thread.id === threadId
              return (
                <li
                  key={thread.id}
                  className={cx(
                    "group flex items-center rounded-md transition-colors hover:bg-surface-muted",
                    current && "bg-surface-muted"
                  )}
                >
                  <button
                    type="button"
                    aria-current={current ? "true" : undefined}
                    onClick={() => {
                      view.select(thread.id)
                    }}
                    className="min-w-0 flex-1 cursor-pointer rounded-md px-2.5 py-2 text-left"
                  >
                    <span className={cx("line-clamp-2 text-callout text-text", current && "font-semibold")}>
                      {title}
                    </span>
                    {thread.sharedWithHousehold ? (
                      <span className="block text-caption text-text-muted">{t.chat.sharedWith}</span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )
      }
    }
  }

  return (
    <aside aria-label={t.chat.threads} className="flex w-60 shrink-0 flex-col gap-2 border-r border-border 2xl:w-72">
      <div className="flex min-h-14 shrink-0 items-center border-b border-border px-3">
        <h2 className="sr-only">{t.chat.threads}</h2>
        <Button variant="secondary" icon={SquarePen} disabled={starting} onClick={start}>
          {t.chat.newChat}
        </Button>
      </div>
      <TextField
        type="search"
        className="px-3"
        label={t.desktop.searchChats}
        labelVisible={false}
        placeholder={t.desktop.searchChats}
        leadingIcon={Search}
        value={query}
        onValueChange={setQuery}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">{list()}</div>
    </aside>
  )
}

/** An empty thread: what the chef does, and ways to begin, laid out across the width. */
const Start = ({ view }: { readonly view: ChatView }) => {
  const { t } = useI18n()
  // A wide touch screen gets this layout, and there Enter doesn't send.
  const touch = useMediaQuery(touchFirstQuery)
  const cardClass =
    "flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-4 text-left text-callout text-text shadow-card transition-[background-color,border-color,box-shadow] hover:border-border-strong hover:shadow-floating active:bg-surface-pressed active:shadow-raised"
  return (
    <div className="m-auto flex w-full max-w-2xl flex-col gap-6 py-6">
      <div className="flex flex-col gap-2">
        <span className="flex size-14 items-center justify-center rounded-xl bg-accent-soft text-on-accent-soft">
          <Icon icon={ChefHat} size={28} />
        </span>
        <p className="text-display text-text">{t.chat.emptyTitle}</p>
        <p className="max-w-md text-body text-text-muted">{t.chat.emptyHint}</p>
      </div>
      {view.readOnly ? null : (
        <div className="grid grid-cols-2 gap-3">
          {t.chat.starters.map((starter) => (
            <button
              key={starter}
              type="button"
              className={cardClass}
              onClick={() => {
                view.send(starter)
              }}
            >
              <span className="text-accent">
                <Icon icon={ChefHat} size={18} />
              </span>
              {starter}
            </button>
          ))}
          <button
            type="button"
            className={cardClass}
            onClick={() => {
              view.setImporting(true)
            }}
          >
            <span className="text-accent">
              <Icon icon={Plus} size={18} />
            </span>
            {t.chat.importTitle}
          </button>
        </div>
      )}
      {/* The keys are explained here, once, where nothing scrolls behind the words. */}
      {view.readOnly || touch ? null : <p className="text-footnote text-text-muted">{t.desktop.sendHint}</p>}
    </div>
  )
}

export const ChatDesktop = ({ view }: { readonly view: ChatView }) => {
  const { t } = useI18n()
  const roomy = useRoomy()
  // Open by default only where there is room for it beside the conversation.
  const [chosen, setChosen] = useState<boolean | undefined>(undefined)
  const { session, active, member } = view
  const { week, meals, planned } = useWeekBeside(session.streaming)
  const recipe = recipeBesideTalk(session.conversation)
  // An empty week has nothing to say, so it does not take room from the conversation unasked.
  const panel = chosen ?? (roomy && (planned || Option.isSome(recipe)))
  const share = useShareThread()
  const [deleting, setDeleting] = useState<ChatThreadId | undefined>(undefined)
  const [dragging, setDragging] = useState(false)
  const addPhotos = useAddPhotos(view)
  const title = active === undefined ? t.chat.title : threadTitle(t, active)

  return (
    <div className="relative flex h-full min-h-0">
      <ThreadColumn view={view} />
      <div
        className="relative min-w-0 flex-1"
        onDragOver={(event) => {
          if (view.readOnly || !event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => {
          const to = event.relatedTarget
          if (!(to instanceof Node) || !event.currentTarget.contains(to)) setDragging(false)
        }}
        onDrop={(event) => {
          setDragging(false)
          if (view.readOnly || !event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          addPhotos([...event.dataTransfer.files].filter((file) => file.type.startsWith("image/")))
        }}
      >
        {dragging ? (
          <div className="glass pointer-events-none absolute inset-3 z-20 flex items-center justify-center gap-3 rounded-tall border-2 border-dashed border-focus text-headline text-text">
            <Icon icon={Image} size={24} />
            {t.chat.dropPhotos}
          </div>
        ) : null}
        <DesktopScreen
          body="flow"
          toolbar={
            <Toolbar title={title} longTitle>
              <div className="ml-auto flex items-center gap-2">
                {active === undefined || active.memberId !== member?.id ? null : (
                  <div className="flex items-center gap-1 text-footnote text-text-muted">
                    <span aria-hidden="true">{t.desktop.shared}</span>
                    <Toggle
                      className="dense:scale-75"
                      checked={active.sharedWithHousehold}
                      label={t.chat.share(title)}
                      onChange={(shared) => {
                        share(active.id, shared)
                      }}
                    />
                  </div>
                )}
                {view.readOnly ? null : (
                  <Button
                    variant="ghost"
                    icon={Link}
                    onClick={() => {
                      view.setImporting(true)
                    }}
                  >
                    {t.chat.importTitle}
                  </Button>
                )}
                {active === undefined || active.memberId !== member?.id ? null : (
                  <IconButton
                    icon={Trash2}
                    label={t.chat.deleteChat}
                    onClick={() => {
                      setDeleting(active.id)
                    }}
                  />
                )}
                {panel ? null : (
                  <IconButton
                    icon={Info}
                    label={t.desktop.showPanel}
                    onClick={() => {
                      setChosen(true)
                    }}
                  />
                )}
              </div>
            </Toolbar>
          }
        >
          <div
            role="log"
            aria-label={t.chat.conversation}
            aria-live="off"
            data-holds-end=""
            tabIndex={-1}
            className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-6 py-5"
          >
            <Transcript view={view} />
            <NotificationsOffer />
            {view.empty ? <Start view={view} /> : null}
          </div>
          <ChatDock view={view} className="sticky bottom-0 z-10 mx-auto w-full max-w-6xl px-5 pt-1 pb-3" edge="right-6">
            <ChatInput view={view} />
          </ChatDock>
        </DesktopScreen>
      </div>
      {panel ? (
        <ContextPanel
          recipe={recipe}
          week={week}
          meals={meals}
          onClose={() => {
            setChosen(false)
          }}
          className="absolute inset-y-0 right-0 z-30 flex w-80 shrink-0 flex-col border-l border-border-glass max-xl:glass-strong max-xl:shadow-popover xl:static xl:bg-surface 2xl:w-96"
        />
      ) : null}
      <ChatImport view={view} />
      <DeleteChat
        chat={deleting}
        onDelete={view.remove}
        onClose={() => {
          setDeleting(undefined)
        }}
      />
    </div>
  )
}
