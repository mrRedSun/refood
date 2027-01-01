import type { ChatThreadId, MemberId } from "@refood/domain"
import {
  Button,
  Check,
  Icon,
  IconButton,
  ListGroup,
  ListRow,
  RotateCcw,
  Sheet,
  Skeleton,
  SquarePen,
  Toggle,
  Trash2
} from "@refood/ui"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { DeleteChat } from "./DeleteChat.tsx"
import { threadTitle, useStartChat } from "./threads.ts"

export interface ThreadsProps {
  readonly me: MemberId
  readonly active: ChatThreadId | undefined
  readonly onSelect: (id: ChatThreadId) => void
  readonly onDelete: (id: ChatThreadId) => Promise<void>
  readonly onClose: () => void
}

/** Shares one of the Member's chats with the Household, or takes it back. */
export const useShareThread = () => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { threads } = useChatSession()
  return (id: ChatThreadId, shared: boolean) => {
    void run(withApi((api) => api.shareThread(id, shared))).then((exit) => {
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok" && threads.state._tag === "Ready") {
        threads.replace(threads.state.value.map((thread) => (thread.id === id ? outcome.value : thread)))
      } else {
        notify(t.chat.actionFailed)
      }
    })
  }
}

const ThreadList = ({ me, active, onSelect, onDelete }: Omit<ThreadsProps, "onClose">) => {
  const { t } = useI18n()
  const { threads } = useChatSession()
  const { start, starting } = useStartChat(onSelect)
  const share = useShareThread()
  const [deleting, setDeleting] = useState<ChatThreadId | undefined>(undefined)

  return (
    <div className="flex flex-col gap-4">
      <Button icon={SquarePen} fullWidth disabled={starting} onClick={start}>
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
          {threads.state.value.map((thread) => (
            <div key={thread.id} className="flex items-center gap-1 pr-2">
              <ListRow
                className="min-w-0 flex-1"
                title={threadTitle(t, thread)}
                {...(thread.sharedWithHousehold ? { description: t.chat.sharedWith } : {})}
                trailing={thread.id === active ? <Icon icon={Check} size={18} /> : null}
                onPress={() => {
                  onSelect(thread.id)
                }}
              />
              {thread.memberId === me ? (
                <>
                  <Toggle
                    checked={thread.sharedWithHousehold}
                    label={t.chat.share(threadTitle(t, thread))}
                    onChange={(shared) => {
                      share(thread.id, shared)
                    }}
                  />
                  <IconButton
                    icon={Trash2}
                    label={t.chat.deleteChatNamed(threadTitle(t, thread))}
                    className="text-text-muted"
                    onClick={() => {
                      setDeleting(thread.id)
                    }}
                  />
                </>
              ) : null}
            </div>
          ))}
        </ListGroup>
      ) : null}
      <DeleteChat
        chat={deleting}
        onDelete={onDelete}
        onClose={() => {
          setDeleting(undefined)
        }}
      />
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
