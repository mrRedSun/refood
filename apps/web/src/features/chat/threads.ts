import type { ChatThread, ChatThreadId } from "@refood/domain"
import { useNavigate } from "@tanstack/react-router"
import { DateTime, Option } from "effect"
import { useState } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import type { Dictionary } from "../../i18n/dictionary.ts"
import { useChatSession } from "./ChatSession.tsx"

export const threadTitle = (t: Dictionary, thread: ChatThread): string =>
  Option.getOrElse(thread.title, () => t.chat.untitled(DateTime.toDateUtc(thread.createdAt)))

/** Starts a chat, then opens it, or hands it to `onStarted`. */
export const useStartChat = (onStarted?: (id: ChatThreadId) => void) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { notify } = useNotices()
  const { startThread } = useChatSession()
  const [starting, setStarting] = useState(false)
  const start = () => {
    setStarting(true)
    void startThread().then((id) => {
      setStarting(false)
      if (id === undefined) notify(t.chat.actionFailed)
      else if (onStarted !== undefined) onStarted(id)
      else void navigate({ to: "/chat", search: { thread: id } })
    })
  }
  return { start, starting }
}
