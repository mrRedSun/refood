import type { ChatThreadId } from "@refood/domain"
import {
  Button,
  ChefHat,
  Composer,
  IconButton,
  MessageCircle,
  RotateCcw,
  Skeleton,
  TopBar,
  UserMessage
} from "@refood/ui"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useMember } from "../../session/Session.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { ImportSheet } from "./ImportSheet.tsx"
import { ThreadsSheet } from "./ThreadsSheet.tsx"
import { TurnView } from "./TurnView.tsx"

/** Whether the open thread is one another Member shared, which only its owner can write to. */
const ReadOnlyWatch = ({
  threadId,
  onChange
}: {
  readonly threadId: ChatThreadId
  readonly onChange: (readOnly: boolean) => void
}) => {
  const member = useMember()
  const threads = useRemote(calls.threads)
  const readOnly =
    threads.state._tag === "Ready" &&
    threads.state.value.some((thread) => thread.id === threadId && thread.memberId !== member?.id)
  useEffect(() => {
    onChange(readOnly)
  }, [readOnly, onChange])
  return null
}

/** The longest message the server takes. */
const messageLimit = 20_000

export const ChatScreen = () => {
  const { t, locale } = useI18n()
  const member = useMember()
  const navigate = useNavigate()
  const { notify } = useNotices()
  const { thread } = useSearch({ from: "/chat" })
  const session = useChatSession()
  const { open, takeScrollTarget, threadId, conversation } = session
  const [draft, setDraft] = useState("")
  const [sheet, setSheet] = useState<"none" | "threads" | "import">("none")
  const [readOnly, setReadOnly] = useState(false)

  // The URL names the open thread; a bare /chat goes back to the one that was open.
  useEffect(() => {
    if (thread !== undefined) open(thread)
  }, [thread, open])
  useEffect(() => {
    if (thread === undefined && threadId !== undefined) {
      void navigate({ to: "/chat", search: { thread: threadId }, replace: true })
    }
  }, [thread, threadId, navigate])

  // Brings the Member's own message into view once. Streaming text never moves the page.
  useEffect(() => {
    const target = takeScrollTarget()
    if (target !== undefined)
      document.getElementById(`chat-entry-${String(target)}`)?.scrollIntoView({ block: "start" })
  }, [conversation.length, takeScrollTarget])

  const send = (text: string) => {
    if (text.length > messageLimit) {
      setDraft(text)
      notify(t.chat.tooLong)
      return
    }
    setDraft("")
    void session.send(text, locale).then((sent) => {
      if (!sent) setDraft(text)
    })
  }

  const close = () => {
    setSheet("none")
  }

  const empty = conversation.length === 0 && session.history === "ready"

  // The signed-in gate is above this screen.
  if (member === undefined) return null

  return (
    <div className="flex min-h-[calc(100dvh-var(--nav-bottom))] flex-col">
      <TopBar
        large
        title={t.chat.title}
        trailing={
          <IconButton
            icon={MessageCircle}
            label={t.chat.threads}
            onClick={() => {
              setSheet("threads")
            }}
          />
        }
      />
      {threadId === undefined ? null : <ReadOnlyWatch key={threadId} threadId={threadId} onChange={setReadOnly} />}
      <div
        role="log"
        aria-label={t.chat.conversation}
        aria-live="off"
        className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-4"
      >
        {session.history === "loading" ? (
          <div role="status" aria-label={t.loading} className="flex flex-col gap-3">
            <Skeleton className="h-10 w-2/3 self-end rounded-xl" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ) : null}
        {session.history === "failed" && threadId !== undefined ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-10">
            <p className="text-callout text-danger">{t.chat.historyFailed}</p>
            <Button
              variant="secondary"
              icon={RotateCcw}
              onClick={() => {
                open(threadId)
              }}
            >
              {t.tryAgain}
            </Button>
          </div>
        ) : null}
        {empty ? (
          <div className="flex flex-1 flex-col justify-end gap-2">
            <EmptyState icon={ChefHat} title={t.chat.emptyTitle} hint={t.chat.emptyHint} />
            {readOnly
              ? null
              : t.chat.starters.map((starter) => (
                  <Button
                    key={starter}
                    variant="secondary"
                    fullWidth
                    onClick={() => {
                      send(starter)
                    }}
                  >
                    {starter}
                  </Button>
                ))}
          </div>
        ) : null}
        {conversation.map((entry) => (
          <div key={entry.key} id={`chat-entry-${String(entry.key)}`} className="scroll-mt-20">
            {entry._tag === "Member" ? (
              <div className="flex flex-col gap-2">
                <UserMessage text={entry.text} />
                {entry.delivery === "failed" ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <p role="alert" className="text-footnote text-danger">
                      {t.chat.notSent}
                    </p>
                    <Button
                      variant="secondary"
                      icon={RotateCcw}
                      disabled={session.streaming}
                      onClick={() => {
                        session.retry(entry.key, entry.text, locale)
                      }}
                    >
                      {t.chat.retry}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <TurnView turnKey={entry.key} turn={entry.turn} />
            )}
          </div>
        ))}
      </div>
      <div className="sticky bottom-(--nav-bottom) mx-auto w-full max-w-4xl bg-bg px-3 pt-1 pb-3">
        {readOnly ? (
          <p className="py-3 text-center text-footnote text-text-muted">{t.chat.readOnly}</p>
        ) : (
          <Composer
            value={draft}
            onValueChange={setDraft}
            onSend={send}
            label={t.chat.composerLabel}
            placeholder={t.chat.composerPlaceholder}
            sendLabel={t.chat.send}
            attachLabel={t.chat.attach}
            onAttach={() => {
              setSheet("import")
            }}
            streaming={session.streaming}
            stopLabel={t.chat.stop}
            onStop={session.stop}
          />
        )}
      </div>
      <ThreadsSheet
        open={sheet === "threads"}
        onClose={close}
        me={member.id}
        active={threadId}
        onSelect={(id) => {
          close()
          setReadOnly(false)
          void navigate({ to: "/chat", search: { thread: id } })
        }}
      />
      <ImportSheet
        open={sheet === "import"}
        onClose={close}
        onImport={(message) => {
          close()
          send(message)
        }}
        onStarted={(job) => {
          close()
          void navigate({ to: "/recipes", search: { job } })
        }}
      />
    </div>
  )
}
