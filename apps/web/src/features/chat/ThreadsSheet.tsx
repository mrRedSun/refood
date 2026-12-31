import type { ChatThread, ChatThreadId, MemberId } from "@refood/domain"
import { Button, Check, Icon, ListGroup, ListRow, RotateCcw, Sheet, Skeleton, SquarePen, Toggle } from "@refood/ui"
import { DateTime, Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"

export interface ThreadsProps {
  readonly me: MemberId
  readonly active: ChatThreadId | undefined
  readonly onSelect: (id: ChatThreadId) => void
  readonly onClose: () => void
}

const ThreadList = ({ me, active, onSelect }: Omit<ThreadsProps, "onClose">) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const threads = useRemote(calls.threads)
  const [creating, setCreating] = useState(false)

  const newChat = () => {
    setCreating(true)
    void run(calls.createThread).then((exit) => {
      setCreating(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") onSelect(outcome.value.id)
      else notify(t.chat.actionFailed)
    })
  }

  const share = (all: readonly ChatThread[], id: ChatThreadId, shared: boolean) => {
    void run(withApi((api) => api.shareThread(id, shared))).then((exit) => {
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        threads.replace(all.map((thread) => (thread.id === id ? outcome.value : thread)))
      } else {
        notify(t.chat.actionFailed)
      }
    })
  }

  const titleOf = (thread: ChatThread): string =>
    Option.getOrElse(thread.title, () => t.chat.untitled(DateTime.toDateUtc(thread.createdAt)))

  return (
    <div className="flex flex-col gap-4">
      <Button icon={SquarePen} fullWidth disabled={creating} onClick={newChat}>
        {t.chat.newChat}
      </Button>
      {threads.state._tag === "Loading" ? <Skeleton className="h-14 w-full rounded-lg" /> : null}
      {threads.state._tag === "Failed" ? (
        <div role="alert" className="flex flex-col items-center gap-2">
          <p className="text-callout text-danger">{t.chat.threadsFailed}</p>
          <Button variant="secondary" icon={RotateCcw} onClick={threads.reload}>
            {t.tryAgain}
          </Button>
        </div>
      ) : null}
      {threads.state._tag === "Ready" && threads.state.value.length === 0 ? (
        <p className="py-6 text-center text-callout text-text-muted">{t.chat.threadsEmpty}</p>
      ) : null}
      {threads.state._tag === "Ready" && threads.state.value.length > 0 ? (
        <ListGroup>
          {threads.state.value.map((thread, _index, all) => (
            <div key={thread.id} className="flex items-center gap-1 pr-2">
              <ListRow
                className="min-w-0 flex-1"
                title={titleOf(thread)}
                {...(thread.sharedWithHousehold ? { description: t.chat.sharedWith } : {})}
                trailing={thread.id === active ? <Icon icon={Check} size={18} /> : null}
                onPress={() => {
                  onSelect(thread.id)
                }}
              />
              {thread.memberId === me ? (
                <Toggle
                  checked={thread.sharedWithHousehold}
                  label={t.chat.share(titleOf(thread))}
                  onChange={(shared) => {
                    share(all, thread.id, shared)
                  }}
                />
              ) : null}
            </div>
          ))}
        </ListGroup>
      ) : null}
    </div>
  )
}

/** The Member's threads and those shared with the Household: switch, start one, share your own. */
export const ThreadsSheet = ({ open, ...props }: ThreadsProps & { readonly open: boolean }) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={props.onClose} title={t.chat.threads} closeLabel={t.close}>
      <ThreadList {...props} />
    </Sheet>
  )
}
