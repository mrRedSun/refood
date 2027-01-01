import type { ChatThreadId } from "@refood/domain"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useMember } from "../../session/Session.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { returnedToDraft, type DraftKey } from "./drafts.ts"
import type { ReadyPhoto } from "./photos.ts"

/** The longest message the server takes. */
const messageLimit = 20_000

/** Everything the Chat screen does, whichever way it is laid out. */
export const useChatView = () => {
  const { t, locale } = useI18n()
  const member = useMember()
  const navigate = useNavigate()
  const { notify } = useNotices()
  const { thread } = useSearch({ from: "/chat" })
  const session = useChatSession()
  const { open, takeScrollTarget, threadId, conversation, threads } = session
  const [importing, setImporting] = useState(false)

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

  // The URL's thread is named a moment before the session has opened it.
  const draftKey: DraftKey = thread ?? threadId ?? "new"
  const send = (text: string, photos: readonly ReadyPhoto[] = []) => {
    if (text.length > messageLimit) {
      session.drafts.write(draftKey, returnedToDraft(session.drafts.read(draftKey), text))
      notify(t.chat.tooLong)
      return
    }
    session.send(text, photos, locale)
  }

  const select = useCallback(
    (id: ChatThreadId) => {
      void navigate({ to: "/chat", search: { thread: id } })
    },
    [navigate]
  )

  const remove = async (id: ChatThreadId) => {
    const open = id === session.threadId
    if (!(await session.remove(id))) notify(t.chat.actionFailed)
    else if (open) void navigate({ to: "/chat", search: {}, replace: true })
  }

  const active =
    threads.state._tag === "Ready" ? threads.state.value.find((candidate) => candidate.id === threadId) : undefined

  return {
    session,
    member,
    /** The open thread as the list knows it, for its title and owner. */
    active,
    /** Another Member's shared thread, which only its owner can write to. */
    readOnly: active !== undefined && active.memberId !== member?.id,
    empty: conversation.length === 0 && session.history === "ready",
    draftKey,
    send,
    select,
    remove,
    importing,
    setImporting
  }
}

export type ChatView = ReturnType<typeof useChatView>
